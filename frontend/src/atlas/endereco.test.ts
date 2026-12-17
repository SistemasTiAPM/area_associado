import { describe, expect, it } from 'vitest';
import { lerEndereco, montarEndereco } from './endereco';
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
});
