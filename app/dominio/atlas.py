"""Atlas de anatomia — apontamento de erro pelo associado (ADR-0029, ADR-0031; `sql/020`, `sql/021`).

O atlas em si não tem dado no banco: malhas, nomes e textos são arquivos
estáticos gerados fora da aplicação (`ferramentas/atlas/`). A única coisa que
o associado ESCREVE é o apontamento de erro numa estrutura — a "lista própria
do atlas", lida pela área científica (`scripts/atlas_apontamentos.sql`).

Regras:
- `atlas_apontamento` é só INSERT para a aplicação (sem UPDATE, sem DELETE):
  apontamento não se edita; corrigir é apontar de novo.
- Limite por CONTAGEM NO BANCO, na transação da gravação (ADR-0020), com a
  linha do associado travada: no máximo `TETO_DIARIO` apontamentos por
  associado em `JANELA` e um por (associado, corpo, estrutura, tipo) na mesma
  janela. Janela móvel: não "zera à meia-noite".
- O atlas tem dois corpos (ADR-0031): `m`, masculino, com identificadores da
  FMA; `f`, feminino, com identificadores da FMA ou da UBERON. O apontamento
  guarda o corpo: a mesma estrutura tem ficha, nome e peça próprios em cada um.
- O comentário é texto livre do titular: passa pelas regras de todo texto
  livre da área (`schemas.texto_livre`: NFC, sem controle além da quebra de
  linha, sem HTML, sem CPF). Vazio vira NULL.
- O identificador da estrutura fica SÓ nesta tabela: nunca em `evento_uso`
  nem em log (o que a pessoa consultou não é registrado).

Bloqueante (SQL): chamar de rota async via `run_in_threadpool`.
"""

from __future__ import annotations

import logging
import re
from datetime import datetime, timedelta, timezone
from typing import Any

from sqlalchemy import text

from . import limites_negocio
from .solicitacoes import schemas

logger = logging.getLogger("area_associado.atlas")

TIPOS: tuple[str, ...] = ("nome", "texto", "modelo", "outro")
CORPOS: tuple[str, ...] = ("m", "f")
# Identificador da estrutura nos ativos do atlas: FMA (os dois corpos) ou UBERON (só o feminino).
RE_ESTRUTURA = re.compile(r"^(?:FMA[0-9]{1,7}|UBERON[0-9]{7})$")
_RE_ESTRUTURA_FMA = re.compile(r"^FMA[0-9]{1,7}$")
RE_VERSAO = re.compile(r"^[0-9a-f]{16}$")
COMENTARIO_MAX = 500

TETO_DIARIO = 10
JANELA = timedelta(hours=24)

MENSAGEM_TETO = ("Você já apontou 10 erros nas últimas 24 horas. Obrigado pela ajuda! "
                 "Tente de novo amanhã.")
MENSAGEM_REPETIDO = ("Você já apontou este tipo de erro nesta estrutura nas últimas 24 horas. "
                     "Já recebemos o seu aviso.")


class ApontamentoInvalido(Exception):
    """400 `entrada_invalida` com `detalhes [{campo, mensagem}]` (sem valores)."""

    def __init__(self, campo: str, mensagem: str) -> None:
        super().__init__("entrada_invalida")
        self.detalhes = [{"campo": campo, "mensagem": mensagem}]


class LimiteApontamentos(Exception):
    """429 `limite_negocio`. `motivo`: `diario` (teto por associado) ou
    `repetido` (mesma estrutura e mesmo tipo dentro da janela)."""

    def __init__(self, motivo: str, mensagem: str) -> None:
        super().__init__("limite_negocio")
        self.motivo = motivo
        self.mensagem = mensagem


def _agora() -> datetime:
    return datetime.now(timezone.utc).replace(tzinfo=None)


def _sessao():
    from ..database import session_scope  # import tardio: testes substituem funções deste módulo

    return session_scope()


def normalizar_comentario(valor: Any) -> str | None:
    """Comentário opcional: aparado e normalizado; vazio (ou ausente) vira None.
    `ValueError` com motivo fixo, nunca com o valor recebido."""
    if valor is None:
        return None
    if not isinstance(valor, str):
        raise ValueError("deve ser texto")
    if not valor.strip():
        return None
    return schemas.texto_livre(valor, maximo=COMENTARIO_MAX, multilinha=True)


_SQL_CONTAR = text(
    "SELECT COUNT(*) AS total, COALESCE(SUM(corpo = :corpo AND estrutura_id = :e AND tipo = :t), 0) AS repetidos "
    "FROM atlas_apontamento WHERE contact_id = :c AND criado_em > :desde"
)
_SQL_INSERIR = text(
    "INSERT INTO atlas_apontamento (criado_em, contact_id, sub_hash, estrutura_id, corpo, tipo, comentario, "
    " versao_conteudo, request_id) "
    "VALUES (:agora, :c, :sub_hash, :e, :corpo, :t, :comentario, :versao, :request_id)"
)


def apontar(*, contact_id: str, sub_hash: str, estrutura: str, tipo: str, comentario: str | None,
            versao: str, corpo: str = "m", request_id: str | None = None) -> int:
    """Grava o apontamento e devolve o `id`. Contagem e gravação na MESMA
    transação, depois de travar a linha do associado (ADR-0020).

    Levanta `ApontamentoInvalido` (entrada fora do contrato) ou
    `LimiteApontamentos` (teto diário ou repetição)."""
    if corpo not in CORPOS:
        raise ApontamentoInvalido("corpo", "opção inválida")
    # `fullmatch`: o `$` do Python aceitaria uma quebra de linha no fim. No corpo masculino só
    # existem identificadores da FMA: UBERON ali é entrada fabricada, não erro apontado.
    padrao = RE_ESTRUTURA if corpo == "f" else _RE_ESTRUTURA_FMA
    if not isinstance(estrutura, str) or not padrao.fullmatch(estrutura):
        raise ApontamentoInvalido("estrutura", "identificador de estrutura inválido")
    if tipo not in TIPOS:
        raise ApontamentoInvalido("tipo", "opção inválida")
    if not isinstance(versao, str) or not RE_VERSAO.fullmatch(versao):
        raise ApontamentoInvalido("versao", "versão do conteúdo inválida")
    try:
        comentario = normalizar_comentario(comentario)
    except ValueError as exc:
        raise ApontamentoInvalido("comentario", str(exc)) from exc

    agora = _agora()
    with _sessao() as db:
        # Serializa os apontamentos do associado: dois workers (ou duas abas) não passam do teto.
        limites_negocio.bloquear_associado(db, contact_id)
        contagem = db.execute(_SQL_CONTAR, {"c": contact_id, "corpo": corpo, "e": estrutura, "t": tipo,
                                            "desde": agora - JANELA}).one()
        if int(contagem.repetidos) >= 1:
            raise LimiteApontamentos("repetido", MENSAGEM_REPETIDO)
        if int(contagem.total) >= TETO_DIARIO:
            raise LimiteApontamentos("diario", MENSAGEM_TETO)
        resultado = db.execute(_SQL_INSERIR, {
            "agora": agora, "c": contact_id, "sub_hash": sub_hash, "e": estrutura, "corpo": corpo, "t": tipo,
            "comentario": comentario, "versao": versao, "request_id": request_id,
        })
        novo_id = resultado.lastrowid
    if not novo_id:
        raise RuntimeError("atlas: apontamento gravado sem id")
    return int(novo_id)
