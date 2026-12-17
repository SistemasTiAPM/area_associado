"""Roteador `/api/v1` — um módulo por recurso."""

from fastapi import APIRouter

from ..erros import RESPOSTAS_ERRO
from . import ajuda, atlas, carteirinha, perfil, privacidade, sessao, solicitacoes, uso

router = APIRouter(prefix="/api/v1", responses=RESPOSTAS_ERRO)
router.include_router(sessao.router)
router.include_router(uso.router)
router.include_router(perfil.router)
router.include_router(privacidade.router)
router.include_router(carteirinha.router)
router.include_router(solicitacoes.router)
router.include_router(ajuda.router)
router.include_router(atlas.router)
