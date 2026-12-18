"""Atlas de anatomia — `/api/v1/atlas` (ADR-0029, ADR-0031; `sql/020`, `sql/021`).

`POST /atlas/apontamentos` [C] [F:`atlas_anatomia`]: o associado aponta um erro
numa estrutura do atlas (nome, texto, peça do modelo ou outro), com comentário
opcional, no corpo em que ele estava (`corpo`: `m` masculino, o padrão, ou `f`
feminino). É a única escrita do atlas: malhas, nomes e textos são arquivos
estáticos.

Ordem das dependências: sessão → CSRF → flag (404 `recurso_desligado`,
regra 19) → vínculo com o CRM (`contexto`) → limite por minuto (memória, por
processo: só contra rajada) → domínio em `run_in_threadpool`, que aplica o
limite de NEGÓCIO por contagem no banco, na transação da gravação (ADR-0020):
10 apontamentos por associado em 24 h e 1 por (corpo, estrutura, tipo) em
24 h → 429 `limite_negocio`.

`evento_uso` sai depois do commit (regra 20) e leva só o `tipo`: o
identificador da estrutura nunca vai para `evento_uso` nem para log.
"""

from __future__ import annotations

import logging
from typing import Annotated, Literal

from fastapi import APIRouter, Depends, Request
from pydantic import BaseModel, ConfigDict, Field, StringConstraints, field_validator
from sqlalchemy.exc import OperationalError, ProgrammingError
from starlette.concurrency import run_in_threadpool

from ... import audit, uso
from ...csrf import exigir_csrf
from ...dominio import atlas
from ...flags import ligada
from ...limites import LimiteJanela
from ...session_guard import require_associado
from ..erros import MENSAGENS_PADRAO, ApiError
from .deps import Contexto, contexto
from .modelos import ApontamentoAtlasResposta

logger = logging.getLogger("area_associado.api.atlas")
router = APIRouter(tags=["atlas"])

# Abuso por minuto (por processo; × 2 workers). O teto de negócio é do banco.
_limite_apontamento = LimiteJanela(maximo=20, janela_s=60)

MENSAGEM_ATLAS_DESLIGADO = "O atlas de anatomia ainda não está disponível por aqui."
MENSAGEM_INDISPONIVEL = "O aviso de erro do atlas está sendo preparado. Tente de novo mais tarde."

_ER_CHECK = 3819  # ER_CHECK_CONSTRAINT_VIOLATED (PyMySQL entrega como OperationalError)
# Coluna `corpo` ausente = `sql/021` ainda não aplicada (PyMySQL entrega como OperationalError;
# a tabela ausente, da `sql/020`, chega como ProgrammingError).
_ER_COLUNA_AUSENTE = 1054  # ER_BAD_FIELD_ERROR


class ApontamentoEntrada(BaseModel):
    """Esquema fechado. `comentario` ausente, `null` ou só espaços = sem comentário.
    `corpo` ausente = masculino (o cliente anterior ao corpo feminino não o envia)."""

    model_config = ConfigDict(extra="forbid")

    estrutura: Annotated[str, StringConstraints(pattern=atlas.RE_ESTRUTURA.pattern)]
    corpo: Literal["m", "f"] = "m"
    tipo: Literal["nome", "texto", "modelo", "outro"]
    # Teto bruto generoso; o limite real (500 depois de aparar e normalizar) é do domínio.
    comentario: str | None = Field(None, max_length=2000)
    versao: Annotated[str, StringConstraints(pattern=atlas.RE_VERSAO.pattern)]

    @field_validator("comentario")
    @classmethod
    def _comentario(cls, v: str | None) -> str | None:
        return atlas.normalizar_comentario(v)


async def exigir_atlas() -> None:
    """Regra 19: flag desligada = 404 `recurso_desligado`, antes de limite e de banco."""
    if not await run_in_threadpool(ligada, "atlas_anatomia"):
        raise ApiError(404, "recurso_desligado", MENSAGEM_ATLAS_DESLIGADO)


def _errno(exc: Exception) -> int | None:
    args = getattr(getattr(exc, "orig", None), "args", ())
    return args[0] if args and isinstance(args[0], int) else None


@router.post("/atlas/apontamentos", status_code=201, response_model=ApontamentoAtlasResposta,
             dependencies=[Depends(require_associado), Depends(exigir_csrf), Depends(exigir_atlas)])
async def apontar_erro_atlas(entrada: ApontamentoEntrada, request: Request,
                             ctx: Contexto = Depends(contexto)) -> dict[str, int]:
    if not _limite_apontamento.permitir(ctx.contact_id):
        raise ApiError(429, "limite_taxa", headers={"Retry-After": "60"})
    sub_hash = audit.hash_sub(ctx.associado.sub)
    if sub_hash is None:
        # Sessão sem `sub` não existe (require_associado); sem o HMAC não há como atribuir o apontamento.
        raise ApiError(403, "nao_permitido")
    request_id = getattr(request.state, "request_id", None)
    try:
        novo_id = await run_in_threadpool(
            atlas.apontar, contact_id=ctx.contact_id, sub_hash=sub_hash, estrutura=entrada.estrutura,
            corpo=entrada.corpo, tipo=entrada.tipo, comentario=entrada.comentario, versao=entrada.versao,
            request_id=request_id)
    except atlas.ApontamentoInvalido as exc:
        raise ApiError(400, "entrada_invalida", detalhes=exc.detalhes) from exc
    except atlas.LimiteApontamentos as exc:
        raise ApiError(429, "limite_negocio", exc.mensagem,
                       detalhes=[{"campo": "limite", "mensagem": exc.motivo}]) from exc
    except ProgrammingError as exc:
        # `sql/020` ainda não aplicada pelo operador: o resto do atlas segue no ar.
        logger.error("atlas: erro de esquema (%s) — sql/020 e sql/021 aplicadas?", type(exc).__name__)
        raise ApiError(503, "recurso_indisponivel", MENSAGEM_INDISPONIVEL) from exc
    except OperationalError as exc:
        if _errno(exc) == _ER_COLUNA_AUSENTE:
            # A `sql/021` ainda não foi aplicada pelo operador. Nada foi gravado.
            logger.error("atlas: coluna ausente em atlas_apontamento — sql/021 aplicada?")
            raise ApiError(503, "recurso_indisponivel", MENSAGEM_INDISPONIVEL) from exc
        if _errno(exc) == _ER_CHECK:
            # CHECK do banco recusou o que a validação deixou passar: bug, não indisponibilidade.
            logger.error("atlas: CHECK do banco recusou a escrita (validação divergente do schema)")
            raise
        logger.error("atlas: banco indisponível (%s)", type(exc).__name__)
        raise ApiError(503, "fonte_indisponivel", MENSAGENS_PADRAO[503][1]) from exc
    # Depois do commit do negócio, em transação própria; nunca lança (regra 20).
    await run_in_threadpool(uso.registrar, "atlas_erro_apontar", "atlas_apontamento",
                            contact_id=ctx.contact_id, sub=ctx.associado.sub, request_id=request_id,
                            detalhes={"tipo": entrada.tipo, "corpo": entrada.corpo})
    return {"id": novo_id}
