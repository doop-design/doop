import type { Catalog } from '..'

export const webhooks: Catalog['webhooks'] = {
  healthOff: 'desativado — nada é enviado',
  healthNoDeliveries: 'nenhuma entrega ainda — envie um teste',
  healthFailing: {
    one: '{count} falha seguida · última {when}: {error}',
    other: '{count} falhas seguidas · última {when}: {error}',
  },
  healthFailed: 'falhou',
  healthDelivered: 'entregue {when} (HTTP {status})',

  eventCommentCreated: 'Um comentário é deixado em um elemento',
  eventCommentReplied: 'Uma resposta chega em uma conversa de comentários',
  eventCommentResolved: 'Uma conversa de comentários é resolvida',
  eventFrameCreated: 'Um frame é criado',
  eventTaskCompleted: 'Um agente conclui um card do quadro',
  eventTaskFailed: 'Um agente falha em um card do quadro',

  loadFailed: 'Não foi possível carregar seus webhooks',
  createFailed: 'Não foi possível criar esse webhook',
  pingAnswered: 'ping respondido com HTTP {status}',
  pingFailed: 'ping falhou: {error}',
  pingNoResponse: 'sem resposta',
  testFailed: 'Não foi possível enviar o teste',
  toggleFailed: 'Não foi possível salvar',
  rotateFailed: 'Não foi possível trocar o segredo',
  removeFailed: 'Não foi possível remover esse webhook',

  newWebhookRow: 'Novo webhook',
  adding: 'Adicionando…',
  addWebhook: 'Adicionar webhook',
  urlAria: 'URL do webhook',

  signingSecretRow: 'Segredo de assinatura',
  copyNow: 'Copie agora. Ele não será mostrado de novo.',
  signatureFormula:
    'signature = “sha256=” + HMAC-SHA256(secret, X-Doop-Timestamp + “.” + raw body). A documentação tem uma verificação pronta.',

  sendTest: 'Enviar teste',
  rotateSecret: 'Trocar segredo',
  turnOff: 'Desativar',
  turnOn: 'Ativar',
  removeAria: 'Remover webhook de {host}',
  remove: 'Remover',
  noWebhooksRow: 'Nenhum webhook ainda',

  rotateConfirmTitle: 'Trocar o segredo de {host}?',
  removeConfirmTitle: 'Remover o webhook de {host}?',
  rotateConfirmDescription: 'Entregas assinadas com o segredo antigo deixam de ser verificadas.',
  removeWebhook: 'Remover webhook',

  madeByAgent: 'Adicionado por {agent} via MCP · só {canvas}',
  scopedToCanvas: 'Só {canvas}',
  canvasGone: 'um canvas que não existe mais',
}
