/** Contrato de `GET /api/v1/sessao` (RF-AU-03). Sem CPF, e-mail, sub ou contact_id. */
export interface Sessao {
  associado: {
    nome: string;
    nome_exibicao: string;
    iniciais: string;
    tipo: string | null;
    status: string | null;
    tem_foto: boolean;
    foto_versao: string | null;
  };
  csrf: string;
  rota_inicial: string;
  flags: Record<ChaveFlag, boolean>;
  config: {
    whatsapp: string;
    show_whatsapp: boolean;
    animations: boolean;
  };
  stub: boolean;
  /** Hub do CRM ou e-mail simulados no servidor: nada do que o associado edita vai ao cadastro real. */
  dados_demonstracao: boolean;
  /** Contagem real de solicitações em `pendente_associado` (0 quando o recurso está indisponível). */
  solicitacoes_aguardando: number;
  /**
   * Prontidão (`app/prontidao.py`): `false` enquanto as migrações do recurso não foram
   * aplicadas. A SPA mostra "em construção" na rota e não chama a API dele.
   */
  recursos: Record<RecursoSessao, boolean>;
  /**
   * Preferências que o shell aplica antes de qualquer tela (ADR-0026). Com a flag
   * `perfil_preferencias` desligada vem o padrão. Guardadas no servidor, nunca no navegador.
   */
  preferencias: {
    fonte: TamanhoFonte;
    /** Como prefere ser chamado; `null` = saudação neutra com o primeiro nome. */
    tratamento: string | null;
  };
  expira_em: string;
}

/** Recursos com prontidão informada por `GET /sessao` (Onda 2). */
export type RecursoSessao = 'solicitacoes' | 'ajuda' | 'privacidade';

export type TamanhoFonte = 'padrao' | 'grande' | 'maior';

/** REQUISITOS §10 — espelho de app/flags.py:FLAGS_CONHECIDAS. */
export type ChaveFlag =
  | 'mensalidade_zero'
  | 'fatura_valor'
  | 'patrocinio'
  | 'clube_economia'
  | 'comunidade_posts'
  | 'wallet'
  | 'erp_financeiro'
  | 'totalpass'
  | 'notificacoes'
  | 'encaminhamento_parceiro'
  | 'reservas'
  | 'inscricoes'
  | 'comunicacao_outbox'
  | 'cancelamento_online'
  | 'lgpd_consentimentos'
  | 'solicitacoes_crm'
  | 'perfil_preferencias'
  | 'atlas_anatomia';

/** Corpo de erro único da API (REQUISITOS §3.0). */
export interface CorpoErro {
  erro: string;
  mensagem: string;
  request_id: string | null;
  detalhes?: { campo: string; mensagem: string }[];
}
