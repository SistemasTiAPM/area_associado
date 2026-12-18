import { describe, expect, it } from 'vitest';
import { enderecoDoCorpo, lerCorpoDoEndereco, lerEndereco, montarEndereco } from './endereco';
import { destinoSeguro } from '../lib/navegacao';

const validos = new Set(['arterias', 'esqueleto', 'musculos']);
const ordem = ['arterias', 'esqueleto', 'musculos'];

describe('endereço do atlas (fragmento da URL)', () => {
  it('sem fragmento: nada selecionado e sistemas pelo padrão da página', () => {
    expect(lerEndereco('', validos)).toEqual({ no: null, sistemas: null });
    expect(lerEndereco('#', validos)).toEqual({ no: null, sistemas: null });
  });

  it('lê a estrutura e os sistemas', () => {
    expect(lerEndereco('#e=FMA24475&s=esqueleto,musculos', validos)).toEqual({ no: 'FMA24475', sistemas: ['esqueleto', 'musculos'] });
  });

  it('`s=` vazio quer dizer todos os sistemas desligados, não o padrão', () => {
    expect(lerEndereco('#s=', validos)).toEqual({ no: null, sistemas: [] });
  });

  it('descarta o que não reconhece em vez de confiar no endereço', () => {
    expect(lerEndereco('#e=FMA24475%2F..&s=esqueleto', validos).no).toBeNull();
    expect(lerEndereco('#e=<script>&s=esqueleto,inventado,ESQUELETO,esqueleto', validos)).toEqual({ no: null, sistemas: ['esqueleto'] });
    expect(lerEndereco(`#e=FMA1&s=${'a'.repeat(700)}`, validos)).toEqual({ no: null, sistemas: null });
  });

  it('monta sempre o mesmo endereço para o mesmo estado, na ordem do manifesto', () => {
    expect(montarEndereco('FMA24475', new Set(['musculos', 'esqueleto']), ordem)).toBe('/atlas#e=FMA24475&s=esqueleto,musculos');
    expect(montarEndereco(null, new Set(['arterias']), ordem)).toBe('/atlas#s=arterias');
    expect(montarEndereco(null, new Set(), ordem)).toBe('/atlas#s=');
    expect(montarEndereco('../x', new Set(['arterias', 'fora']), ordem)).toBe('/atlas#s=arterias');
  });

  it('ida e volta, e o destino é aceito pela navegação segura', () => {
    const destino = montarEndereco('FMA3736', new Set(['arterias', 'esqueleto']), ordem);
    expect(destinoSeguro(destino)).toBe(destino);
    expect(lerEndereco(destino.slice(destino.indexOf('#')), validos)).toEqual({ no: 'FMA3736', sistemas: ['arterias', 'esqueleto'] });
  });

  // ---------------------------------------------------------------- corpo (ADR-0031)
  it('sem `c`, vale o masculino: os endereços anteriores ao corpo feminino levam ao mesmo ponto', () => {
    expect(lerCorpoDoEndereco('')).toBe('m');
    expect(lerCorpoDoEndereco('#e=FMA24475&s=esqueleto')).toBe('m');
    expect(montarEndereco('FMA24475', new Set(['esqueleto']), ordem, 'm')).toBe('/atlas#e=FMA24475&s=esqueleto');
  });

  it('lê o corpo feminino e não confia em corpo desconhecido', () => {
    expect(lerCorpoDoEndereco('#c=f')).toBe('f');
    expect(lerCorpoDoEndereco('#c=f&e=UBERON0000995&s=reprodutor')).toBe('f');
    expect(lerCorpoDoEndereco('#c=m')).toBe('m');
    for (const adulterado of ['#c=F', '#c=x', '#c=', '#c=f%2F..', '#c=feminino', '#c=__proto__', `#c=f&s=${'a'.repeat(700)}`]) {
      expect(lerCorpoDoEndereco(adulterado)).toBe('m');
    }
  });

  it('identificador UBERON (corpo feminino) é aceito no endereço; o que não é FMA nem UBERON, não', () => {
    const femininos = new Set(['esqueleto', 'reprodutor']);
    expect(lerEndereco('#c=f&e=UBERON0000995&s=reprodutor', femininos)).toEqual({ no: 'UBERON0000995', sistemas: ['reprodutor'] });
    expect(lerEndereco('#c=f&e=UBERON995', femininos).no).toBeNull();
    expect(lerEndereco('#c=f&e=uberon0000995', femininos).no).toBeNull();
    expect(lerEndereco('#c=f&e=CL0000057', femininos).no).toBeNull();
  });

  it('monta o endereço do corpo feminino com `c` na frente, ida e volta, aceito pela navegação segura', () => {
    const ordemFem = ['esqueleto', 'reprodutor', 'mama'];
    const destino = montarEndereco('UBERON0000995', new Set(['reprodutor', 'esqueleto']), ordemFem, 'f');
    expect(destino).toBe('/atlas#c=f&e=UBERON0000995&s=esqueleto,reprodutor');
    expect(destinoSeguro(destino)).toBe(destino);
    const fragmento = destino.slice(destino.indexOf('#'));
    expect(lerCorpoDoEndereco(fragmento)).toBe('f');
    expect(lerEndereco(fragmento, new Set(ordemFem))).toEqual({ no: 'UBERON0000995', sistemas: ['esqueleto', 'reprodutor'] });
  });

  it('entrada num corpo: só o corpo, sem estrutura nem sistemas (cada corpo tem os seus)', () => {
    expect(enderecoDoCorpo('f')).toBe('/atlas#c=f');
    expect(enderecoDoCorpo('m')).toBe('/atlas#c=m');
    expect(destinoSeguro(enderecoDoCorpo('f'))).toBe('/atlas#c=f');
    expect(lerEndereco('#c=f', validos)).toEqual({ no: null, sistemas: null });
  });
});
