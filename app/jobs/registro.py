"""Tabela de jobs do serviço `area-associado-jobs` (docs/JOBS.md §2 espelha esta lista).

O WordPress (ADR-0006) NÃO entra nesta onda. Job novo = entrada aqui + teste +
linha na tabela do runbook.
"""

from __future__ import annotations

from datetime import time as dtime

from .. import prontidao
from ..dominio.solicitacoes import esquema
from ..config import get_settings
from . import carteirinha, comunicacao, ligacoes, mensagens, rd, solicitacoes
from .agenda import Quando
from .base import Job


def _solicitacoes_prontas() -> str | None:
    return None if prontidao.disponivel("solicitacoes") else "sql/010, 012 ou 013 ausente (solicitações)"


def _crm_pronto() -> str | None:
    """Espelho e sincronização dependem das colunas da sql/015 (ADR-0023)."""
    motivo = _solicitacoes_prontas()
    if motivo is None and not esquema.colunas_crm_presentes():
        motivo = "sql/015 ausente (espelho no CRM)"
    return motivo


def _mensagens_prontas() -> str | None:
    """A outbox de mensagens nasce na sql/016 (ADR-0024)."""
    motivo = _crm_pronto()
    if motivo is None and not esquema.paridade_presente():
        motivo = "sql/016 ausente (mensagens)"
    return motivo


def _rd_pronto() -> str | None:
    """A fila de sincronia do RD nasce na sql/018 (ADR-0027)."""
    return None if prontidao.disponivel("rd") else "sql/018 ausente (sincronia do RD)"


def jobs() -> tuple[Job, ...]:
    s = get_settings()
    return (
        Job("espelhar_solicitacoes", Quando(intervalo_s=s.jobs_intervalo_espelho),
            lambda ctx: solicitacoes.espelhar_solicitacoes(ctx), pronto=_crm_pronto, efeito_externo=True,
            descricao="outbox crm_* → solicitacao.criar (ocorrência); promove criada→enviada; retém o resto"),
        Job("sincronizar_solicitacoes", Quando(intervalo_s=s.jobs_intervalo_sync),
            lambda ctx: solicitacoes.sincronizar_solicitacoes(ctx), pronto=_crm_pronto,
            efeito_externo=True,
            descricao="solicitacao.listar por contato (cadência + teto de linhas) → transições na mudança do CRM"),
        Job("enviar_mensagens", Quando(intervalo_s=s.jobs_intervalo_mensagens),
            lambda ctx: mensagens.enviar_mensagens(ctx), pronto=_mensagens_prontas, efeito_externo=True,
            descricao="outbox solicitacao_mensagem → solicitacao.interagir (conversa com a Central); purga do texto"),
        Job("marcar_sem_retorno", Quando(intervalo_s=s.jobs_intervalo_sem_retorno),
            solicitacoes.marcar_sem_retorno, pronto=_solicitacoes_prontas,
            descricao="marcador A05 no 1º vencimento do prazo; fila de ligações no 2º"),
        Job("enviar_comunicacao", Quando(intervalo_s=s.jobs_intervalo_comunicacao),
            lambda ctx: comunicacao.enviar_comunicacao(ctx), pronto=_solicitacoes_prontas, efeito_externo=True,
            descricao="outbox comunicacao_evento → e-mail transacional (A04, A05, A06, A16); canal rd é do enviar_rd"),
        Job("enviar_rd", Quando(intervalo_s=s.jobs_intervalo_rd),
            lambda ctx: rd.enviar_rd(ctx), pronto=_solicitacoes_prontas, efeito_externo=True,
            descricao="outbox comunicacao_evento (canal rd) → conversão no RD Station; RD inativo = suprimido"),
        Job("sincronizar_rd", Quando(intervalo_s=s.jobs_intervalo_rd),
            lambda ctx: rd.sincronizar_rd(ctx), pronto=_rd_pronto, efeito_externo=True,
            descricao="rd_contato_sync → campos cf_apm_* do contato no RD (autorização, frequência, cancelamento)"),
        Job("entregar_fila_ligacoes", Quando(horario=dtime(hour=s.jobs_ligacoes_hora)),
            ligacoes.entregar_fila_ligacoes, pronto=_solicitacoes_prontas, efeito_externo=True,
            descricao="fila de ligações do dia por e-mail interno à Central (sem telefone; spec §10.5)"),
        Job("situacao_carteirinhas", Quando(horario=dtime(hour=s.jobs_situacao_hora)),
            lambda ctx: carteirinha.situacao_carteirinhas(ctx), pronto=carteirinha.pronto,
            descricao="associado.situacao no hub para quem acessou em 90 dias; revogação"),
    )


def por_nome() -> dict[str, Job]:
    return {j.nome: j for j in jobs()}
