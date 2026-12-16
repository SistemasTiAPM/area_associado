"""Smoke do RD Station (ADR-0027; docs/CONTRATO-RD.md).

Uso (no serviço de JOBS, que é quem tem a credencial do RD):
    docker compose --profile jobs exec area-associado-jobs python -m scripts.check_rd

Renova o access token e faz UMA leitura inócua (`GET /platform/contacts/fields`).
Imprime só nomes e tipos dos campos `cf_apm_*` — nunca segredo, token, e-mail ou
dado de contato. Não envia conversão nenhuma.

Sai com 0 quando a integração está desligada (nada a verificar) ou conforme;
sai com 1 se a credencial for recusada, o RD estiver fora ou a conta não tiver
o campo-chave `cf_apm_contactid`. Campo opcional ausente é só aviso: o job o
omite do envio.
"""

from __future__ import annotations

import sys

from app.config import get_settings
from app.integracoes.rdstation import CAMPO_CHAVE, CAMPOS_PERMITIDOS, URL_BASE, RdError, obter_rd


def main() -> int:
    s = get_settings()
    print(f"RD_MODE     : {s.rd_mode}")
    if s.rd_mode == "desligado":
        print("integração desligada: nada sai para o RD (evento do canal rd nasce suprimido).")
        return 0
    print(f"destino     : {URL_BASE if s.rd_mode == 'real' else 'simulado em memória'}")
    print(f"tags        : {', '.join(s.rd_tags_lista) or '-'}")
    try:
        campos = obter_rd().campos_da_conta()
    except RdError as exc:
        print(f"FALHA: {exc.codigo} (HTTP {exc.status})", file=sys.stderr)
        if exc.codigo == "credencial":
            print("       confira RD_CLIENT_ID, RD_CLIENT_SECRET e RD_REFRESH_TOKEN no .env.jobs", file=sys.stderr)
        return 1
    print(f"campos cf_* na conta: {len(campos)}")
    ok = True
    for nome in sorted(CAMPOS_PERMITIDOS):
        tipo = campos.get(nome)
        if tipo is not None:
            print(f"  ok      {nome} ({tipo})")
        elif nome == CAMPO_CHAVE:
            print(f"  FALTA   {nome} — campo-chave: sem ele nada é enviado", file=sys.stderr)
            ok = False
        else:
            print(f"  aviso   {nome} não existe na conta: será omitido dos envios (P-46)")
    if obter_rd().consumir_troca_de_refresh_token():
        print("AVISO: o RD devolveu um refresh token NOVO nesta renovação; ele vale só na memória deste "
              "processo. Gere e grave o token atual no .env.jobs.", file=sys.stderr)
    print("resultado   : conforme" if ok else "resultado   : NÃO conforme")
    return 0 if ok else 1


if __name__ == "__main__":
    sys.exit(main())
