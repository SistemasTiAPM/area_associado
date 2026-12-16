"""Job `entregar_fila_ligacoes` — fila de ligações da Central sem backoffice
(spec §10.5; TI-59; caminho provisório até a Onda 6).

Todo dia, na hora configurada (`JOBS_LIGACOES_HORA`, 8h), manda UM e-mail
interno a `CENTRAL_EMAIL` com as ligações a fazer. Hoje entram na fila (por
`dominio.comunicacao.pedir_ligacao`): pedido de cancelamento com "aceito
conversar" e solicitação sem retorno pela segunda vez. A ordem da régua
(renovação, passagem para efetivo, novo associado…) depende de fontes que ainda
não existem (cobrança, diferenças do cadastro) e entra com elas.

- O item é listado enquanto está `pendente`, a solicitação dele não foi
  encerrada e tem até 30 dias. A aplicação NÃO muda `fila_ligacao` (sem UPDATE,
  sql/012): "sair da fila" é derivado do estado da solicitação. O resultado da
  ligação (atendeu, não atendeu…) é do backoffice.
- Minimização: nome, número de associado, motivo, tipo e protocolo do CRM. Sem
  telefone, e-mail, CPF ou texto do associado — o atendente consulta o CRM.
- Sem `CENTRAL_EMAIL`, sem itens ou em simulação (`JOBS_APLICAR=0`): nada sai.
  Com `SMTP_MODE=stub` fora de development/test também não (P-27): o job avisa
  no log e a fila é relida no dia seguinte.
- Falha de envio: três tentativas na mesma rodada; persistindo, a rodada fecha
  com erro e a fila é relida amanhã (nada se perde: a fila é derivada).
"""

from __future__ import annotations

import logging
from datetime import datetime, timedelta, timezone
from typing import Any

from sqlalchemy import text

from .. import audit
from ..config import get_settings
from ..dominio.solicitacoes import esquema, rotulos
from ..integracoes import email as email_mod
from ..integracoes.email import EmailError
from .agenda import fuso_local
from .base import Contexto
from .comunicacao import envio_efetivo
from .politica import PERMANENTE, SISTEMICO, classificar_email

logger = logging.getLogger("area_associado.jobs.ligacoes")

JANELA_DIAS = 30
MAXIMO_ITENS = 200
TENTATIVAS = 3
PAUSA_S = 20.0
# Ordem da lista: quem pediu cancelamento primeiro (a conversa pode reverter o pedido).
_ORDEM = {"cancelamento_conversa": 0, "sem_retorno_2": 1}


def _sessao():
    from ..database import session_scope  # import tardio: testes substituem

    return session_scope()


def _sql_fila(com_protocolo: bool, do_contato: bool) -> Any:
    protocolo = "s.crm_protocolo" if com_protocolo else "NULL"
    filtro = "AND f.contact_id = :contato " if do_contato else ""
    return text(
        f"SELECT f.id, f.motivo, f.criada_em, s.tipo_servico, {protocolo} AS protocolo, p.nome, p.num_contato "
        "FROM fila_ligacao f "
        "JOIN solicitacao s ON s.id = f.referencia_id AND s.contact_id = f.contact_id "
        "LEFT JOIN associado_perfil p ON p.contact_id = f.contact_id "
        "WHERE f.status = 'pendente' AND f.referencia_tipo = 'solicitacao' AND f.criada_em >= :desde "
        "AND s.status NOT IN ('concluida_positiva', 'concluida_negativa', 'cancelada') "
        + filtro +
        "ORDER BY f.criada_em, f.id LIMIT :maximo"
    )


def itens_do_dia(agora: datetime, contact_id: str | None = None) -> list[dict[str, str | None]]:
    """Ligações a fazer, na ordem de atendimento. `novo` = entrou nas últimas 24 h.
    `contact_id` restringe a um associado (ensaio e testes)."""
    fuso = fuso_local()
    parametros: dict[str, Any] = {"desde": agora - timedelta(days=JANELA_DIAS), "maximo": MAXIMO_ITENS}
    if contact_id is not None:
        parametros["contato"] = contact_id
    with _sessao() as db:
        linhas = db.execute(_sql_fila(esquema.colunas_crm_presentes(), contact_id is not None), parametros).all()
    itens: list[tuple[int, datetime, dict[str, str | None]]] = []
    for r in linhas:
        desde = r.criada_em.replace(tzinfo=timezone.utc).astimezone(fuso)
        itens.append((_ORDEM.get(str(r.motivo), 9), r.criada_em, {
            "motivo": str(r.motivo),
            "nome": r.nome,
            "num_contato": r.num_contato,
            "tipo": rotulos.rotulo_tipo(r.tipo_servico),
            "protocolo": r.protocolo,
            "desde": desde.strftime("%d/%m/%Y"),
            "novo": "sim" if agora - r.criada_em <= timedelta(hours=24) else None,
        }))
    return [item for _, _, item in sorted(itens, key=lambda t: (t[0], t[1]))]


def entregar_fila_ligacoes(ctx: Contexto) -> None:
    s = get_settings()
    itens = itens_do_dia(ctx.agora)
    ctx.lidos = len(itens)
    if not itens:
        return
    if not s.central_email:
        logger.warning("fila de ligações: %d item(ns) e CENTRAL_EMAIL ausente — nada entregue", len(itens))
        ctx.erros += 1
        return
    if not ctx.aplicar:
        logger.info("fila de ligações (simulação): %d item(ns) seriam enviados à Central", len(itens))
        return
    if not envio_efetivo():
        logger.warning("fila de ligações: SMTP_MODE=stub em %s — %d item(ns) não entregues (P-27)",
                       s.app_env, len(itens))
        ctx.erros += 1
        return
    hoje = ctx.agora.replace(tzinfo=timezone.utc).astimezone(fuso_local()).strftime("%d/%m/%Y")
    assunto, corpo = email_mod.texto_fila_ligacoes(hoje, itens)
    codigo = "smtp_indisponivel"
    for tentativa in range(1, TENTATIVAS + 1):
        try:
            email_mod.enviar(s.central_email, assunto, corpo)
        except EmailError as exc:
            falha = classificar_email(exc)
            codigo = falha.codigo
            logger.error("fila de ligações: envio falhou (%s, tentativa %d de %d)", codigo, tentativa, TENTATIVAS)
            if falha.classe in (PERMANENTE, SISTEMICO) or tentativa == TENTATIVAS or ctx.esperar(PAUSA_S):
                break
            continue
        ctx.gravados = len(itens)
        audit.registrar_sistema(categoria="negocio", tipo="fila_ligacoes_entregue", origem=ctx.job,
                                detalhes={"itens": len(itens),
                                          "novos": sum(1 for i in itens if i.get("novo"))})
        return
    ctx.erros += 1
    ctx.erro_sistemico = f"fila de ligações não entregue: {codigo}"
    audit.registrar_sistema(categoria="erro", tipo="fila_ligacoes_falhou", severidade="erro", origem=ctx.job,
                            detalhes={"itens": len(itens), "codigo": codigo})
