"""RD Station simulado (`RD_MODE=stub`; só em development/test — o `Settings`
recusa fora deles). Determinístico e em memória: guarda as conversões que
"saíram", valida o corpo com a MESMA função do cliente real e permite ensaiar
falhas. Nada sai da máquina.
"""

from __future__ import annotations

import threading
import uuid
from collections.abc import Mapping
from typing import Any

from ..config import get_settings
from .rdstation import RdError, montar_conversao

_NS = uuid.UUID("3f6a1f0e-7c1d-5b7e-9a55-0d5e57a7c0de")

# Campos como a conta de produção é esperada (tipos a confirmar na P-46).
CAMPOS_PADRAO: dict[str, str] = {
    "cf_apm_contactid": "STRING",
    "cf_apm_categoria": "STRING",
    "cf_apm_canal_preferido": "STRING",
    "cf_apm_cancelamento_pedido": "BOOLEAN",
    "cf_apm_suprimir_ofertas": "BOOLEAN",
}


class ClienteRdStub:
    def __init__(self) -> None:
        self._lock = threading.Lock()
        self.conversoes: list[dict[str, Any]] = []
        self.campos: dict[str, str] = dict(CAMPOS_PADRAO)
        # Próximas falhas a devolver (uma por chamada), na ordem.
        self.falhas: list[RdError] = []
        self.refresh_mudou = False

    def _falhar_se_pedido(self) -> None:
        with self._lock:
            if self.falhas:
                raise self.falhas.pop(0)

    def enviar_conversao(self, identificador: str, email: str, campos: Mapping[str, Any]) -> str | None:
        corpo = montar_conversao(identificador, email, campos, get_settings().rd_tags_lista)
        self._falhar_se_pedido()
        with self._lock:
            self.conversoes.append(corpo["payload"])
            numero = len(self.conversoes)
        return str(uuid.uuid5(_NS, f"{identificador}:{numero}"))

    def campos_da_conta(self) -> dict[str, str]:
        self._falhar_se_pedido()
        with self._lock:
            return dict(self.campos)

    def consumir_troca_de_refresh_token(self) -> bool:
        with self._lock:
            mudou, self.refresh_mudou = self.refresh_mudou, False
        return mudou
