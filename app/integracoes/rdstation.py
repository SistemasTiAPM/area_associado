"""Cliente do RD Station Marketing (ADR-0027; contrato em docs/CONTRATO-RD.md).

Só o serviço de jobs usa este módulo (regra 16; o processo web nunca fala com
o RD). O que a área faz no RD é pouco e fechado:

- `POST /auth/token` — troca o refresh token por um access token (24 h), que
  vive SÓ na memória do processo. Se o RD devolver um refresh token diferente,
  ele passa a valer na memória e o cliente levanta a bandeira
  `refresh_token_mudou` para o job avisar o operador (o `.env.jobs` precisa ser
  atualizado; segredo não vai para o banco — regra 4).
- `POST /platform/events?event_type=conversion` — evento de conversão com os
  campos `cf_apm_*` DENTRO do payload. É assim que o estado do contato chega ao
  RD: o `PATCH` de contato não aceita `cf_*` na documentação e tem teto de 24
  chamadas por contato por dia.
- `GET /platform/contacts/fields` — confere quais `cf_apm_*` existem na conta e
  de que tipo são (leitura inócua do `scripts/check_rd.py` e do job).

O que NUNCA sai daqui: CPF, `available_for_mailing`, nome, telefone, qualquer
campo fora de `CAMPOS_PERMITIDOS`. O e-mail vai porque é a chave do contato na
API do RD; a chave da APM é `cf_apm_contactid`.

Transporte: URL fixa (constante, não configuração), timeout explícito, sem
seguir redirect, corpo de resposta com teto de bytes e NUNCA logado.
"""

from __future__ import annotations

import logging
import math
import re
import threading
import time
from collections.abc import Iterable, Mapping
from typing import Any, Protocol

import httpx

from ..config import get_settings
from .email import email_valido, normalizar_email

logger = logging.getLogger("area_associado.rdstation")

URL_BASE = "https://api.rd.services"
_CORPO_MAX = 256 * 1024
_MARGEM_TOKEN_S = 300
_RETRY_PADRAO_S = 60
_RETRY_TETO_S = 3600

# Campos que a área pode enviar (REQUISITOS §5.9). Fora desta lista = bug do chamador.
CAMPO_CHAVE = "cf_apm_contactid"
CAMPOS_PERMITIDOS: frozenset[str] = frozenset({
    CAMPO_CHAVE,
    "cf_apm_categoria",
    "cf_apm_canal_preferido",
    "cf_apm_cancelamento_pedido",
    "cf_apm_suprimir_ofertas",
})

_RE_IDENTIFICADOR = re.compile(r"^[a-z][a-z0-9_]{2,63}$")
_RE_GUID = re.compile(r"^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$")
_RE_TAG = re.compile(r"^[a-z0-9][a-z0-9_-]{0,39}$")
_RE_UUID_EVENTO = re.compile(r"^[A-Za-z0-9_.:-]{1,64}$")
_RE_CONTROLE = re.compile(r"[\x00-\x1f\x7f]")
_RE_CPF = re.compile(r"(^|[^0-9a-fA-F])[0-9]{3}\.?[0-9]{3}\.?[0-9]{3}-?[0-9]{2}([^0-9a-fA-F]|$)")
_RE_SLUG = re.compile(r"[^a-z0-9_]+")
_VALOR_MAX = 120


class RdError(Exception):
    """Falha do RD com código estável (nosso). Nunca carrega texto do RD.

    Códigos: `desligado`, `credencial`, `limite_taxa`, `entrada_invalida`,
    `nao_encontrado`, `conteudo_recusado`, `fonte_indisponivel`.
    """

    def __init__(self, codigo: str, status: int = 503, *, retry_after: int | None = None,
                 detalhe: str | None = None) -> None:
        super().__init__(codigo)
        self.codigo = codigo
        self.status = status
        self.retry_after = retry_after
        # Só `error_type` do RD reduzido a um slug (ex.: `invalid_option`), para o log. Nunca a mensagem.
        self.detalhe = detalhe


class ClienteRd(Protocol):
    def enviar_conversao(self, identificador: str, email: str, campos: Mapping[str, Any]) -> str | None: ...
    def campos_da_conta(self) -> dict[str, str]: ...
    def consumir_troca_de_refresh_token(self) -> bool: ...


# ----------------------------------------------------------------- payload
def _slug(valor: Any, padrao: str = "erro") -> str:
    texto = _RE_SLUG.sub("_", str(valor or "").lower()).strip("_")[:48]
    return texto if texto and texto[0].isalpha() else padrao


def _valor(campo: str, valor: Any) -> str | bool | int:
    if isinstance(valor, bool):
        return valor
    if isinstance(valor, int):
        if not -1_000_000_000 <= valor <= 1_000_000_000:
            raise RdError("conteudo_recusado", 400, detalhe=campo)
        return valor
    if not isinstance(valor, str):
        raise RdError("conteudo_recusado", 400, detalhe=campo)
    limpo = " ".join(valor.split())
    if not limpo or len(limpo) > _VALOR_MAX or _RE_CONTROLE.search(valor) or _RE_CPF.search(limpo):
        raise RdError("conteudo_recusado", 400, detalhe=campo)
    return limpo


def montar_conversao(identificador: str, email: str, campos: Mapping[str, Any],
                     tags: Iterable[str] = ()) -> dict[str, Any]:
    """Corpo do evento de conversão (função pura). Recusa (`conteudo_recusado`)
    tudo o que a área não pode mandar: campo fora da allowlist, valor com cara
    de CPF, e-mail inválido, evento sem `cf_apm_contactid`."""
    if not isinstance(identificador, str) or not _RE_IDENTIFICADOR.match(identificador):
        raise RdError("conteudo_recusado", 400, detalhe="conversion_identifier")
    endereco = normalizar_email(email) if isinstance(email, str) else ""
    if not endereco or len(endereco) > 254 or not email_valido(endereco):
        raise RdError("conteudo_recusado", 400, detalhe="email")
    if not isinstance(campos, Mapping):
        raise RdError("conteudo_recusado", 400, detalhe="campos")
    chave = campos.get(CAMPO_CHAVE)
    if not isinstance(chave, str) or not _RE_GUID.match(chave):
        raise RdError("conteudo_recusado", 400, detalhe=CAMPO_CHAVE)
    payload: dict[str, Any] = {"conversion_identifier": identificador, "email": endereco}
    for campo in sorted(campos):
        if campo not in CAMPOS_PERMITIDOS:
            raise RdError("conteudo_recusado", 400, detalhe=_slug(campo, "campo"))
        valor = campos[campo]
        if valor is None:
            continue
        payload[campo] = _valor(campo, valor)
    lista = [t for t in tags if isinstance(t, str) and _RE_TAG.match(t)]
    if lista:
        payload["tags"] = sorted(set(lista))
    return {"event_type": "CONVERSION", "event_family": "CDP", "payload": payload}


def _tipo_do_erro(corpo: Any) -> str | None:
    """`error_type` do corpo de erro do RD (objeto ou lista), reduzido a slug."""
    erros = corpo.get("errors") if isinstance(corpo, dict) else None
    if isinstance(erros, list) and erros:
        erros = erros[0]
    if isinstance(erros, dict) and isinstance(erros.get("error_type"), str):
        return _slug(erros["error_type"])
    if isinstance(corpo, dict) and isinstance(corpo.get("error_type"), str):
        return _slug(corpo["error_type"])
    return None


def _retry_after(corpo: Any) -> int:
    """429 do RD: `remaining_time` em milissegundos. Sem ele, o padrão."""
    restante = corpo.get("remaining_time") if isinstance(corpo, dict) else None
    if isinstance(restante, bool) or not isinstance(restante, (int, float)) or restante <= 0:
        return _RETRY_PADRAO_S
    return max(1, min(_RETRY_TETO_S, math.ceil(restante / 1000)))


# -------------------------------------------------------------------- real
class ClienteRdReal:
    def __init__(self, transporte: httpx.BaseTransport | None = None) -> None:
        s = get_settings()
        self._transporte = transporte  # testes: httpx.MockTransport
        self._client_id = s.rd_client_id or ""
        self._segredo = s.rd_client_secret or ""
        self._refresh = s.rd_refresh_token or ""
        self._tags = s.rd_tags_lista
        self._timeout = httpx.Timeout(s.rd_timeout, connect=min(5.0, s.rd_timeout))
        self._lock = threading.Lock()
        self._token: tuple[str, float] | None = None
        self._refresh_mudou = False
        self._pausa_ate = 0.0

    def _http(self) -> httpx.Client:
        return httpx.Client(base_url=URL_BASE, timeout=self._timeout, follow_redirects=False,
                            transport=self._transporte, headers={"Accept": "application/json"})

    @staticmethod
    def _corpo(r: httpx.Response) -> Any:
        if len(r.content) > _CORPO_MAX:
            logger.error("rd: resposta grande demais (%d bytes)", len(r.content))
            raise RdError("fonte_indisponivel")
        try:
            return r.json()
        except ValueError:
            return None

    # ------------------------------------------------------------- token
    def _obter_token(self, renovar: bool = False) -> str:
        with self._lock:
            if not renovar and self._token and self._token[1] > time.monotonic():
                return self._token[0]
            refresh = self._refresh
        if not (self._client_id and self._segredo and refresh):
            raise RdError("credencial", 401)
        try:
            with self._http() as cliente:
                r = cliente.post("/auth/token", json={"client_id": self._client_id, "client_secret": self._segredo,
                                                      "refresh_token": refresh})
        except httpx.HTTPError as exc:
            logger.error("rd: token indisponível (%s)", type(exc).__name__)
            raise RdError("fonte_indisponivel") from exc
        corpo = self._corpo(r)
        if r.status_code in (400, 401, 403):
            logger.error("rd: renovação do token recusada (HTTP %s, %s)", r.status_code,
                         _tipo_do_erro(corpo) or "sem_tipo")
            raise RdError("credencial", 401, detalhe=_tipo_do_erro(corpo))
        if r.status_code == 429:
            raise self._limite(corpo)
        if r.status_code != 200 or not isinstance(corpo, dict):
            logger.error("rd: renovação do token falhou (HTTP %s)", r.status_code)
            raise RdError("fonte_indisponivel")
        token = corpo.get("access_token")
        if not isinstance(token, str) or not token:
            raise RdError("fonte_indisponivel")
        expira = corpo.get("expires_in")
        validade = int(expira) if isinstance(expira, (int, float)) and not isinstance(expira, bool) else 86400
        novo = corpo.get("refresh_token")
        with self._lock:
            self._token = (token, time.monotonic() + max(60, validade - _MARGEM_TOKEN_S))
            if isinstance(novo, str) and novo and novo != self._refresh:
                # Vale na memória deste processo; o operador precisa levar ao `.env.jobs`.
                self._refresh = novo
                self._refresh_mudou = True
        return token

    def consumir_troca_de_refresh_token(self) -> bool:
        """True uma única vez depois que o RD devolveu um refresh token diferente."""
        with self._lock:
            mudou, self._refresh_mudou = self._refresh_mudou, False
        return mudou

    # ----------------------------------------------------------- chamada
    def _limite(self, corpo: Any) -> RdError:
        espera = _retry_after(corpo)
        with self._lock:
            self._pausa_ate = time.monotonic() + espera
        return RdError("limite_taxa", 429, retry_after=espera)

    def _chamar(self, metodo: str, caminho: str, *, json: dict[str, Any] | None = None,
                params: dict[str, str] | None = None) -> Any:
        with self._lock:
            restante = self._pausa_ate - time.monotonic()
        if restante > 0:
            raise RdError("limite_taxa", 429, retry_after=max(1, math.ceil(restante)))
        for tentativa in (1, 2):
            token = self._obter_token(renovar=tentativa == 2)
            try:
                with self._http() as cliente:
                    r = cliente.request(metodo, caminho, json=json, params=params,
                                        headers={"Authorization": f"Bearer {token}"})
            except httpx.HTTPError as exc:
                logger.error("rd: %s %s falhou (%s)", metodo, caminho, type(exc).__name__)
                raise RdError("fonte_indisponivel") from exc
            if r.status_code == 401 and tentativa == 1:
                continue  # token vencido antes da hora: renova UMA vez
            return self._interpretar(metodo, caminho, r)
        raise RdError("fonte_indisponivel")  # pragma: no cover - o laço sempre retorna

    def _interpretar(self, metodo: str, caminho: str, r: httpx.Response) -> Any:
        corpo = self._corpo(r)
        if 200 <= r.status_code < 300:
            return corpo
        tipo = _tipo_do_erro(corpo)
        if 300 <= r.status_code < 400:
            # Redirect não é seguido (regra 16): destino fora do contrato.
            logger.error("rd: %s %s respondeu redirect (HTTP %s) — recusado", metodo, caminho, r.status_code)
            raise RdError("fonte_indisponivel")
        if r.status_code in (401, 403):
            logger.error("rd: %s %s sem autorização (HTTP %s, %s)", metodo, caminho, r.status_code, tipo or "sem_tipo")
            raise RdError("credencial", r.status_code, detalhe=tipo)
        if r.status_code == 429:
            raise self._limite(corpo)
        if r.status_code == 404:
            raise RdError("nao_encontrado", 404, detalhe=tipo)
        if r.status_code in (400, 414, 422):
            logger.error("rd: %s %s recusou a entrada (HTTP %s, %s)", metodo, caminho, r.status_code, tipo or "sem_tipo")
            raise RdError("entrada_invalida", r.status_code, detalhe=tipo)
        logger.error("rd: %s %s indisponível (HTTP %s)", metodo, caminho, r.status_code)
        raise RdError("fonte_indisponivel")

    # ---------------------------------------------------------- operações
    def enviar_conversao(self, identificador: str, email: str, campos: Mapping[str, Any]) -> str | None:
        """Envia a conversão e devolve o `event_uuid` (None se o RD não informar).
        Sem resposta depois de enviada = resultado incerto: repetir só duplica a
        conversão no histórico do contato, o que o RD tolera."""
        corpo_envio = montar_conversao(identificador, email, campos, self._tags)
        corpo = self._chamar("POST", "/platform/events", json=corpo_envio, params={"event_type": "conversion"})
        uuid_evento = corpo.get("event_uuid") if isinstance(corpo, dict) else None
        return uuid_evento if isinstance(uuid_evento, str) and _RE_UUID_EVENTO.match(uuid_evento) else None

    def campos_da_conta(self) -> dict[str, str]:
        """`api_identifier → data_type` dos campos personalizados da conta."""
        corpo = self._chamar("GET", "/platform/contacts/fields")
        lista = corpo.get("fields") if isinstance(corpo, dict) else None
        if not isinstance(lista, list):
            raise RdError("fonte_indisponivel")
        campos: dict[str, str] = {}
        for item in lista:
            if not isinstance(item, dict):
                continue
            nome, tipo = item.get("api_identifier"), item.get("data_type")
            if isinstance(nome, str) and re.fullmatch(r"cf_[a-z0-9_]{1,60}", nome):
                campos[nome] = tipo if isinstance(tipo, str) and re.fullmatch(r"[A-Z\[\]]{1,16}", tipo) else "STRING"
        return campos


# ----------------------------------------------------------------- fábrica
_instancia: ClienteRd | None = None
_instancia_lock = threading.Lock()


def obter_rd() -> ClienteRd:
    """Cliente do modo configurado. `RD_MODE=desligado` → `RdError('desligado')`:
    quem chama (jobs) confere `rd_ativo()` antes."""
    global _instancia
    with _instancia_lock:
        if _instancia is None:
            modo = get_settings().rd_mode
            if modo == "real":
                _instancia = ClienteRdReal()
            elif modo == "stub":
                from .rdstation_stub import ClienteRdStub

                _instancia = ClienteRdStub()
            else:
                raise RdError("desligado", 404)
        return _instancia


def redefinir_rd(cliente: ClienteRd | None = None) -> None:
    """Testes: injeta um cliente (ou limpa para recriar pelo Settings)."""
    global _instancia
    with _instancia_lock:
        _instancia = cliente
