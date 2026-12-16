"""Jobs do RD Station (ADR-0027; TI-53; REQUISITOS §3.17 RF-CM-03/04; docs/CONTRATO-RD.md).

`enviar_rd` — consome o canal `rd` da outbox `comunicacao_evento`. Cada gatilho
vira um evento de conversão (`minha_apm_a04` …) com os campos `cf_apm_*` do
contato no payload. Antes de enviar: o fato ainda vale? (RF-SO-12) A supressão
mudou desde a produção? (cancelamento, autorização retirada, frequência mínima.)

`sincronizar_rd` — consome `rd_contato_sync` (sql/018): leva o ESTADO ATUAL do
contato (`cf_apm_suprimir_ofertas`, `cf_apm_cancelamento_pedido`, canal e
categoria) numa conversão `minha_apm_preferencias`. É assim que a retirada da
autorização chega ao RD em até um ciclo — "supressão por campos" (DEC-18).

RD inativo (`RD_MODE=desligado`, flag `comunicacao_outbox` desligada ou
`sql/018` ausente): o evento do canal `rd` é `suprimido: sem_credencial`
(RF-CM-01; gatilho velho não é disparado depois) e a fila de sincronia só
acumula a marca — quando o RD ligar, sai o estado do dia, não o histórico.

O e-mail do contato é lido do cache `associado_perfil` na hora e nunca é
gravado na outbox. Sem `JOBS_APLICAR=1` nada sai: o job só relata.
"""

from __future__ import annotations

import logging
import threading
import time
from collections.abc import Sequence
from datetime import datetime
from typing import Any

from sqlalchemy import bindparam, text

from .. import audit, flags, prontidao
from ..config import get_settings
from ..dominio import comunicacao as dominio
from ..integracoes import email as email_mod
from ..integracoes.rdstation import CAMPO_CHAVE, RdError, obter_rd
from . import comunicacao as outbox
from .base import Contexto
from .politica import (
    DISJUNTOR_SEGUIDAS,
    MAX_TENTATIVAS,
    PERMANENTE,
    SISTEMICO,
    TRANSITORIO,
    Falha,
    classificar_rd,
    proxima_tentativa,
)

logger = logging.getLogger("area_associado.jobs.rd")

# Tabela gatilho → `conversion_identifier`. PROVISÓRIA: a definitiva é do
# Marketing, dono da conta e dos fluxos (P-46). Estável por gatilho.
IDENTIFICADORES: dict[str, str] = {g: f"minha_apm_{g.lower()}" for g in dominio.GATILHOS}
IDENTIFICADOR_ESTADO = "minha_apm_preferencias"
CAMPOS_TTL_S = 3600.0
RECUO_TETO = MAX_TENTATIVAS - 1  # a sincronia de estado nunca desiste: recuo no teto de 60 min

_campos_lock = threading.Lock()
_campos_cache: tuple[float, dict[str, str]] | None = None


def _sessao():
    from ..database import session_scope  # import tardio: testes substituem

    return session_scope()


def rd_ativo() -> bool:
    """A área pode falar com o RD agora? Modo ligado, flag `comunicacao_outbox`
    ligada e `sql/018` aplicada. Qualquer um faltando = inativo (falha fechada)."""
    return (get_settings().rd_mode != "desligado" and flags.ligada("comunicacao_outbox")
            and prontidao.disponivel("rd"))


def redefinir() -> None:
    """Testes: esquece os campos da conta lidos do RD."""
    global _campos_cache
    with _campos_lock:
        _campos_cache = None


def campos_da_conta() -> dict[str, str]:
    """`cf_*` existentes na conta do RD e o tipo de cada um, lidos uma vez por hora."""
    global _campos_cache
    agora = time.monotonic()
    with _campos_lock:
        if _campos_cache is not None and agora - _campos_cache[0] < CAMPOS_TTL_S:
            return dict(_campos_cache[1])
    campos = obter_rd().campos_da_conta()
    if CAMPO_CHAVE not in campos:
        # Sem a chave da APM o contato não é identificável no RD: configuração, não dado.
        raise RdError("campo_chave_ausente", 503)
    with _campos_lock:
        _campos_cache = (agora, campos)
    return dict(campos)


# ------------------------------------------------------------------ estado
class SemEmail(Exception):
    """O contato não tem e-mail válido no cache: não há como endereçar o RD."""


def estado_do_contato(db: Any, contact_id: str) -> tuple[str, dict[str, Any]]:
    """(e-mail, campos `cf_apm_*`) lidos AGORA. Levanta `SemEmail`."""
    perfil = db.execute(text("SELECT email, tipo_associado FROM associado_perfil WHERE contact_id = :c"),
                        {"c": contact_id}).first()
    destino = email_mod.normalizar_email(perfil.email) if perfil is not None and perfil.email else ""
    if not destino or not email_mod.email_valido(destino):
        raise SemEmail()
    campos: dict[str, Any] = {
        CAMPO_CHAVE: contact_id,
        "cf_apm_categoria": perfil.tipo_associado or None,
        "cf_apm_canal_preferido": dominio.preferencias_de_envio(db, contact_id)[1],
        "cf_apm_cancelamento_pedido": dominio.cancelamento_pedido(db, contact_id),
        "cf_apm_suprimir_ofertas": dominio.suprimir_ofertas(db, contact_id),
    }
    return destino, campos


def ajustar_a_conta(campos: dict[str, Any], conta: dict[str, str]) -> dict[str, Any]:
    """Só os campos que EXISTEM na conta, no tipo que ela declara. Campo ausente
    é omitido (o RD recusaria o evento inteiro); booleano em campo de texto vira
    `sim`/`nao`."""
    saida: dict[str, Any] = {}
    for nome, valor in campos.items():
        tipo = conta.get(nome)
        if tipo is None or valor is None:
            continue
        if isinstance(valor, bool) and tipo != "BOOLEAN":
            valor = "sim" if valor else "nao"
        elif isinstance(valor, str) and tipo == "BOOLEAN":
            continue  # tipo trocado na conta: não adivinha
        saida[nome] = valor
    return saida


def _avisar_troca_de_refresh_token(job: str) -> None:
    if not obter_rd().consumir_troca_de_refresh_token():
        return
    logger.error("rd: o RD devolveu um refresh token NOVO — atualize RD_REFRESH_TOKEN no .env.jobs "
                 "(o antigo pode deixar de valer no próximo reinício)")
    audit.registrar_sistema(categoria="seguranca", tipo="rd_refresh_token_mudou", severidade="aviso", origem=job,
                            detalhes={"acao": "atualizar RD_REFRESH_TOKEN no .env.jobs"})


def _falha(exc: RdError) -> Falha:
    falha = classificar_rd(exc)
    if exc.detalhe:
        logger.error("rd: recusa do RD (%s, tipo %s)", falha.codigo, exc.detalhe)
    return falha


# ---------------------------------------------------------- job: eventos
def enviar_rd(ctx: Contexto, *, ids: Sequence[int] | None = None) -> None:
    s = get_settings()
    itens = outbox.fila(ctx.agora, s.jobs_lote, ids, canal="rd")
    ctx.lidos = len(itens)
    if not itens:
        return
    if not rd_ativo():
        # RF-CM-01: sem RD o gatilho não fica guardado para depois (nos dois modos).
        for r in itens:
            if outbox._suprimir(r, "sem_credencial", ctx.agora):
                ctx.gravados += 1
        return
    conta: dict[str, str] | None = None
    seguidas = 0
    simulados: list[str] = []
    for r in itens:
        if ctx.parar():
            return
        ctx.pulso()
        # 1) O fato ainda vale e a supressão não mudou desde a produção.
        try:
            with _sessao() as db:
                mudou = False
                if r.referencia_tipo == "solicitacao":
                    mudou = outbox.fato_mudou(r, outbox._fato(db, r))
                motivo = None if mudou else dominio.motivo_supressao(
                    db, gatilho=r.gatilho, contact_id=str(r.contact_id), canal="rd")
                destino, campos = ("", {}) if mudou or motivo else estado_do_contato(db, str(r.contact_id))
        except outbox.SemConteudo as exc:
            ctx.erros += 1
            if ctx.aplicar:
                outbox._registrar_falha(r, PERMANENTE, exc.codigo, ctx.agora, origem="rd_api", job=ctx.job)
            else:
                simulados.append(f"{r.id}:{r.gatilho}=falharia({exc.codigo})")
            continue
        except SemEmail:
            ctx.erros += 1
            if ctx.aplicar:
                outbox._registrar_falha(r, PERMANENTE, "sem_email", ctx.agora, origem="rd_api", job=ctx.job)
            else:
                simulados.append(f"{r.id}:{r.gatilho}=falharia(sem_email)")
            continue
        if mudou or motivo:
            if outbox._suprimir(r, "fato_mudou" if mudou else motivo, ctx.agora):
                ctx.gravados += 1
            continue
        # 2) Envio (só com JOBS_APLICAR=1).
        if not ctx.aplicar:
            simulados.append(f"{r.id}:{r.gatilho}")
            continue
        try:
            if conta is None:
                conta = campos_da_conta()
            if not outbox._reivindicar(r, ctx.agora):
                continue  # outro consumidor pegou ou a linha mudou entre a leitura e o envio
            externo = obter_rd().enviar_conversao(IDENTIFICADORES[r.gatilho], destino, ajustar_a_conta(campos, conta))
        except RdError as exc:
            falha = _falha(exc)
            ctx.erros += 1
            if falha.classe == SISTEMICO:
                # Credencial, limite ou configuração: devolve a linha sem gastar tentativa.
                outbox._devolver(r, ctx.agora)
                ctx.erro_sistemico = f"disjuntor: {falha.codigo}"
                return
            outbox._registrar_falha(r, falha.classe, falha.codigo, ctx.agora, origem="rd_api", job=ctx.job)
            if falha.classe == TRANSITORIO:
                seguidas += 1
                if seguidas >= DISJUNTOR_SEGUIDAS:
                    ctx.erro_sistemico = f"disjuntor: {seguidas} falhas seguidas ({falha.codigo})"
                    return
            continue
        seguidas = 0
        if outbox._marcar_enviado(r, ctx.agora, origem="rd_api", externo_id=externo, de=("enviando",)):
            ctx.gravados += 1
    if ctx.aplicar:
        _avisar_troca_de_refresh_token(ctx.job)
    if simulados:
        logger.info("rd (simulação): %d conversão(ões) seriam enviadas: %s", len(simulados), ", ".join(simulados[:10]))


# ---------------------------------------------------------- job: estado
_SQL_FILA_SYNC = (
    "SELECT contact_id, versao, tentativas FROM rd_contato_sync "
    "WHERE pendente_desde IS NOT NULL AND (proxima_em IS NULL OR proxima_em <= :agora)"
)
# Só fecha a versão que o job leu: mudança feita durante o envio mantém a linha pendente.
_SQL_SYNC_OK = text(
    "UPDATE rd_contato_sync SET pendente_desde = IF(versao = :versao, NULL, pendente_desde), tentativas = 0, "
    " proxima_em = NULL, erro_codigo = NULL, sincronizado_em = :agora, externo_id = :externo, atualizado_em = :agora "
    "WHERE contact_id = :c"
)
_SQL_SYNC_ERRO = text(
    "UPDATE rd_contato_sync SET tentativas = LEAST(tentativas + 1, 20), proxima_em = :proxima, erro_codigo = :codigo, "
    " atualizado_em = :agora WHERE contact_id = :c"
)
# Sem e-mail ou recusa definitiva: não há o que repetir. A próxima mudança marca de novo.
_SQL_SYNC_DESISTIR = text(
    "UPDATE rd_contato_sync SET pendente_desde = IF(versao = :versao, NULL, pendente_desde), proxima_em = NULL, "
    " erro_codigo = :codigo, atualizado_em = :agora WHERE contact_id = :c"
)


def _sync_fechar(sql: Any, contact_id: str, agora: datetime, **extra: Any) -> None:
    with _sessao() as db:
        db.execute(sql, {"c": contact_id, "agora": agora, **extra})


def _fila_sync(agora: datetime, lote: int, contatos: Sequence[str] | None) -> list[Any]:
    sql, params = _SQL_FILA_SYNC, {"agora": agora, "lote": int(lote)}
    if contatos is not None:
        sql += " AND contact_id IN :contatos"
        params["contatos"] = list(contatos)
    consulta = text(sql + " ORDER BY pendente_desde, contact_id LIMIT :lote")
    if contatos is not None:
        consulta = consulta.bindparams(bindparam("contatos", expanding=True))
    with _sessao() as db:
        return list(db.execute(consulta, params).all())


def sincronizar_rd(ctx: Contexto, *, contatos: Sequence[str] | None = None) -> None:
    """`contatos` restringe a rodada (ensaio e testes), como `ids` em `enviar_rd`."""
    if not rd_ativo():
        return  # a marca fica: quando o RD ligar, sai o estado do dia
    if contatos is not None and not contatos:
        return
    s = get_settings()
    itens = _fila_sync(ctx.agora, s.jobs_lote, contatos)
    ctx.lidos = len(itens)
    conta: dict[str, str] | None = None
    seguidas = 0
    simulados = 0
    for r in itens:
        if ctx.parar():
            return
        ctx.pulso()
        cid = str(r.contact_id)
        try:
            with _sessao() as db:
                destino, campos = estado_do_contato(db, cid)
        except SemEmail:
            ctx.erros += 1
            if ctx.aplicar:
                _sync_fechar(_SQL_SYNC_DESISTIR, cid, ctx.agora, versao=int(r.versao), codigo="sem_email")
            continue
        if not ctx.aplicar:
            simulados += 1
            continue
        try:
            if conta is None:
                conta = campos_da_conta()
            externo = obter_rd().enviar_conversao(IDENTIFICADOR_ESTADO, destino, ajustar_a_conta(campos, conta))
        except RdError as exc:
            falha = _falha(exc)
            ctx.erros += 1
            if falha.classe == SISTEMICO:
                ctx.erro_sistemico = f"disjuntor: {falha.codigo}"
                return
            if falha.classe == PERMANENTE:
                _sync_fechar(_SQL_SYNC_DESISTIR, cid, ctx.agora, versao=int(r.versao), codigo=falha.codigo)
                audit.registrar_sistema(categoria="erro", tipo="rd_sincronia_falhou", severidade="erro",
                                        origem=ctx.job, contact_id=cid, detalhes={"codigo": falha.codigo})
                continue
            tentativa = min(int(r.tentativas) + 1, RECUO_TETO)
            _sync_fechar(_SQL_SYNC_ERRO, cid, ctx.agora, proxima=proxima_tentativa(tentativa, ctx.agora),
                         codigo=falha.codigo)
            seguidas += 1
            if seguidas >= DISJUNTOR_SEGUIDAS:
                ctx.erro_sistemico = f"disjuntor: {seguidas} falhas seguidas ({falha.codigo})"
                return
            continue
        seguidas = 0
        _sync_fechar(_SQL_SYNC_OK, cid, ctx.agora, versao=int(r.versao), externo=externo)
        ctx.gravados += 1
    if ctx.aplicar:
        _avisar_troca_de_refresh_token(ctx.job)
    if simulados:
        logger.info("rd (simulação): %d contato(s) teriam os campos sincronizados", simulados)
