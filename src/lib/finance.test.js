import test from 'node:test';
import assert from 'node:assert/strict';
import {
  formatInputCurrency, centsToMasked, parseMaskedToCents, formatBRL, maskedPreview,
  ym, addMonths, diffMonths, installmentAt, paidBefore, firstInvoiceMonth,
  expenseState, summarize, migrateLegacy, sanitizeFinance, parseInvoiceText, detectInvoiceMonth,
  invoiceStartMonth, monthShort, emptyFinance,
  availableLimitCents, creditLimitError, spendingByCategory, monthlyTotals,
  isAllowedEmailDomain
} from './finance.js';

test('dinheiro: máscara em reais (o que digita é reais, vírgula só p/ centavos)', () => {
  // validação principal: digitar 5000 salva R$ 5.000,00 (antes salvava R$ 50,00)
  assert.equal(formatInputCurrency('5000'), '5.000');
  assert.equal(parseMaskedToCents('5000'), 500000);
  assert.equal(parseMaskedToCents('5.000'), 500000);
  assert.equal(formatInputCurrency('50,90'), '50,90');
  assert.equal(parseMaskedToCents('50,90'), 5090);
  assert.equal(formatInputCurrency('2544,62'), '2.544,62');
  assert.equal(parseMaskedToCents('2.544,62'), 254462);
  assert.equal(parseMaskedToCents('0,05'), 5);
  assert.equal(parseMaskedToCents('1.234,56'), 123456);
  assert.equal(parseMaskedToCents(''), 0);
  assert.equal(parseMaskedToCents('R$ 5.000,00'), 500000);
  assert.equal(centsToMasked(254462), '2.544,62');
  assert.equal(centsToMasked(500000), '5.000,00');
  assert.equal(centsToMasked(0), '');
  assert.ok(formatBRL(254462).includes('2.544,62'));
  // ida e volta: o que sai do campo volta igual
  assert.equal(parseMaskedToCents(centsToMasked(500000)), 500000);
  assert.equal(parseMaskedToCents(formatInputCurrency('5000')), 500000);
  // prévia formatada ao lado do campo
  assert.equal(maskedPreview('5000'), 'R$ 5.000,00');
  assert.equal(maskedPreview('50,90'), 'R$ 50,90');
  assert.equal(maskedPreview(''), '');
});

test('meses absolutos', () => {
  assert.equal(addMonths('2026-11', 2), '2027-01');
  assert.equal(addMonths('2026-01', -1), '2025-12');
  assert.equal(diffMonths('2026-11', '2027-02'), 3);
  assert.equal(ym(new Date(2026, 10, 17)), '2026-11');
});

test('parcelas somam exatamente o total (sem perder centavos)', () => {
  const total = 65999; // R$ 659,99 em 10x
  let soma = 0;
  for (let k = 1; k <= 10; k++) soma += installmentAt(total, 10, k);
  assert.equal(soma, total);
  assert.equal(paidBefore(total, 10, 10), total);
  assert.equal(paidBefore(total, 10, 0), 0);
});

test('fatura: mês de vencimento da primeira parcela', () => {
  const nu = { closingDay: 1, dueDay: 10 };
  assert.equal(firstInvoiceMonth(nu, new Date(2026, 10, 17)), '2026-12'); // fechou dia 1 -> vence 10/dez
  const itau = { closingDay: 25, dueDay: 5 };
  assert.equal(firstInvoiceMonth(itau, new Date(2026, 10, 10)), '2026-12'); // fecha 25/nov, vence 5/dez
  assert.equal(firstInvoiceMonth(itau, new Date(2026, 10, 28)), '2027-01'); // já fechou
  const mp = { closingDay: 5, dueDay: 15 };
  assert.equal(firstInvoiceMonth(mp, new Date(2026, 10, 3)), '2026-11'); // antes de fechar, vence 15/nov
});

test('estado do gasto ao longo dos meses', () => {
  const e = { amountCents: 30000, installments: 3, startMonth: '2026-11' };
  assert.equal(expenseState(e, '2026-10').status, 'scheduled');
  const m1 = expenseState(e, '2026-11');
  assert.equal(m1.status, 'active');
  assert.equal(m1.currentInstallment, 1);
  assert.equal(m1.remainingCents, 30000);
  assert.equal(expenseState(e, '2027-01').remainingCents, 10000);
  assert.equal(expenseState(e, '2027-02').status, 'paid');
  assert.equal(expenseState(e, '2027-03').status, 'archived');
});

test('resumo: limite usado não depende do mês exibido', () => {
  const cards = [{ id: 'c1', name: 'Nubank' }];
  const expenses = [{ id: 'e1', amountCents: 30000, installments: 3, startMonth: '2026-11', paymentMethod: 'credit', cardId: 'c1' }];
  const base = { fixedExpenses: [{ id: 'f', amountCents: 10000, paidMonths: ['2026-11'] }], expenses, cards, salaryCents: 100000, nowMonth: '2026-11' };
  const a = summarize({ ...base, viewMonth: '2026-11' });
  const b = summarize({ ...base, viewMonth: '2027-01' });
  assert.equal(a.cardUsage.c1, 30000);
  assert.equal(b.cardUsage.c1, 30000);
  assert.equal(a.committed, 10000 + 10000);
  assert.equal(a.freeBalance, 100000 - 20000);
  assert.equal(a.paidFixed, 10000);
});

test('migração dos dados antigos (reais -> centavos, ciclo -> mês absoluto)', () => {
  const old = {
    salary: 2544.62,
    cards: [{ id: 'card-1', name: 'Nubank', limit: 5200, closingDay: 1, dueDay: 10 }],
    fixedExpenses: [{ id: 'fix-1', name: 'Aluguel', amount: 1200 }],
    expenses: [{ id: 'exp-1', what: 'GTA', where: 'Steam', amount: 659.99, paymentMethod: 'credit', cardId: 'card-1', installments: 10, startCycle: 1 }]
  };
  const m = migrateLegacy(old, '2026-11');
  assert.equal(m.salaryCents, 254462);
  assert.equal(m.cards[0].limitCents, 520000);
  assert.equal(m.fixedExpenses[0].amountCents, 120000);
  assert.equal(m.expenses[0].amountCents, 65999);
  assert.equal(m.expenses[0].startMonth, '2026-12');
});

test('sanitizeFinance aceita lixo sem quebrar', () => {
  assert.deepEqual(sanitizeFinance(null), emptyFinance());
  const s = sanitizeFinance({ salaryCents: 'abc', cards: 'x', expenses: [{ id: 1, installments: 999 }] }, '2026-11');
  assert.equal(s.salaryCents, 0);
  assert.equal(s.expenses[0].installments, 48);
  assert.equal(s.expenses[0].startMonth, '2026-11');
});

test('leitor de fatura: fatura real Mercado Pago nov/2026 — só as 19 compras, sem falsos', () => {
  // Trecho fiel da fatura real: resumo, seção de consumo e ofertas de parcelamento.
  const cards = [{ id: 'mp', name: 'Mercado Pago', limitCents: 1122000, closingDay: 5, dueDay: 10 }];
  const texto = [
    'Essa é sua fatura de novembro de 2026',
    'Total a pagar Vence em Limite total Saque total',
    '10/11/2026 R$ 11.220,00 R$ 50,00',
    'R$ 2.248,35',
    'Parcelamento de fatura Pagamento mínimo',
    'Até 1 + 15x R$ 254,45 R$ 337,26',
    'Juros do parcelamento 8,90% a.m. (178,19% a.a), IOF 0,25% a.m. (3,05% a.a.) + Juros do rotativo 17,90% a.m. (621,39% a.a.), IOF 0,25% a.m. (3,05% a.a.) +',
    'Consumos de 06/10 a 05/11 R$ 2.248,35 Juros do mês anterior R$ 0,00',
    'Tarifas e encargos R$ 0,00 Pagamentos e créditos devolvidos R$ 2.680,48',
    'Total da fatura de outubro R$ 2.680,48',
    'Total R$ 2.248,35',
    'Detalhes de consumo',
    'Movimentações na fatura',
    'Data Movimentações Valor em R$',
    '13/10 Pagamento da fatura de outubro/2026 R$ 2.680,48',
    'Cartão Visa [************8825]',
    'Data Movimentações Valor em R$',
    '06/09 MERCADOLIVRE*MERCADOLIVRE Parcela 2 de 5 R$ 7,67',
    '06/09 MERCADOLIVRE*MERCADOLI Parcela 2 de 5 R$ 30,02',
    '09/09 MERCADOLIVRE*MERCADOLIVRE Parcela 2 de 2 R$ 839,00',
    '09/09 MERCADOLIVRE*MERCADOLIVRE Parcela 2 de 5 R$ 57,58',
    '12/09 Steam Parcela 2 de 3 R$ 15,99',
    '16/09 MP *MERCADOLIVRE Parcela 2 de 10 R$ 95,89',
    '10/10 MERCADOLIVRE*MERCADOLIVRE Parcela 1 de 5 R$ 15,87',
    '10/10 MERCADOLIVRE*MERCADOLIVRE Parcela 1 de 2 R$ 20,50',
    '11/11 PG *KEOTO LTDA KE Parcela 12 de 12 R$ 205,83',
    '01/05 MP*NOVAEDUCACAOLTDA Parcela 7 de 12 R$ 24,75',
    '15/05 LITE *VivoEasyAnual Parcela 6 de 12 R$ 30,00',
    'Total R$ 1.343,10',
    'Cartão Visa [************3914]',
    'Data Movimentações Valor em R$',
    '08/09 ANNA VARIEDADES LTDA Parcela 2 de 2 R$ 22,00',
    '10/09 GAL Parcela 2 de 4 R$ 555,25',
    '10/10 MILLY CAKE R$ 37,00',
    '11/10 JIM.COM ADRIANA CARVALHO R$ 119,89',
    '01/11 CONCESSIONARIA BAHIA R$ 7,70',
    '01/11 CONCESSIONARIA BAHIA R$ 7,70',
    '01/11 DeijanioDaConceic R$ 56,71',
    '17/03 PRIMAVERA MOVEIS Parcela 8 de 10 R$ 99,00',
    'Total R$ 905,25',
    'Parcele a fatura do seu Cartão de Crédito Mercado Pago',
    '1 + [2]x R$ 818,85 1 + [3]x R$ 641,22',
    'Total: R$ 1.637,70 Total: R$ 1.923,66',
    'Limite utilizado R$ 5.013,33 no valor exato indicado no parcelamento',
    'Limite disponível R$ 6.206,67 e paga menos encargos.',
    'Saque disponível R$ 50,00',
    'Tarifa de saque R$ 9,90 na fatura do próximo mês junto com os encargos.',
    'Juros do rotativo 17,90% a.m. (621,39% a.a.)',
    'CET (Custo Efetivo Total) rotativo 426,35% a.a',
    'Compras parceladas R$ 2.764,98',
    'Total R$ 2.764,98'
  ].join('\n');
  const { cardId, items, credits, invoiceMonth } = parseInvoiceText(texto, 'fatura-cartao-mercado-pago-2026-11.pdf', cards);
  assert.equal(cardId, 'mp');
  assert.equal(invoiceMonth, '2026-11'); // mês da fatura detectado no texto, não o mês exibido
  assert.equal(items.length, 19);
  assert.equal(credits.length, 0); // nada de crédito nesta fatura
  const soma = items.reduce((acc, i) => acc + i.installmentCents, 0);
  assert.equal(soma, 224835); // R$ 2.248,35, igual ao total da fatura
  // Nenhum falso positivo: nada de pagamento, total, limite, juros, IOF ou CET
  assert.ok(!items.some((i) => /pagamento|total|limite|juros|iof|cet|saque|tarifa/i.test(i.what)));
  // As duas cobranças idênticas do mesmo dia são preservadas (não são duplicata)
  const bahia = items.filter((i) => i.what === 'CONCESSIONARIA BAHIA');
  assert.equal(bahia.length, 2);
  assert.equal(bahia[0].installmentCents, 770);
  assert.equal(bahia[0].date, '01/11');
  // Todo item traz a data da linha (usada na dedup da importação)
  assert.ok(items.every((i) => typeof i.date === 'string' && i.date.length > 0));
  // Parcelas reconhecidas
  const gal = items.find((i) => i.what === 'GAL');
  assert.equal(gal.currentInstallment, 2);
  assert.equal(gal.totalInstallments, 4);
  assert.equal(gal.installmentCents, 55525);
});

test('leitor de fatura: fatura real Mercado Pago dez/2026 — 18x colapsa e reembolso abate o total', () => {
  // Trecho fiel da fatura real. A compra em 18x vinha como 18 linhas
  // (1/18..18/18 de R$ 393,33) e cada uma virava um gasto de 18x — o
  // restante a pagar explodia para R$ 71.083,73. E o reembolso de
  // R$ 7.044,60 (99,5% do total R$ 7.080,00) abate a compra: sobram
  // R$ 35,40 em dez/2026 e as parcelas futuras somem.
  // Consumos R$ 8.186,31 − reembolso R$ 7.044,60 = total R$ 1.141,71.
  const cards = [{ id: 'mp', name: 'Mercado Pago', limitCents: 1122000, closingDay: 5, dueDay: 10 }];
  const texto = [
    'Essa é sua fatura de dezembro de 2026',
    'Total a pagar Vence em Limite total Saque total',
    '10/12/2026 R$ 11.220,00 R$ 50,00',
    'R$ 1.141,71',
    'Parcelamento de fatura Pagamento mínimo',
    'Até 1 + 15x R$ 129,34 R$ 1.141,71',
    'Juros do parcelamento 8,90% a.m. (178,19% a.a), IOF 0,25% a.m. (3,05% a.a.) + Juros do rotativo 17,90% a.m. (621,39% a.a.), IOF 0,25% a.m. (3,05% a.a.) +',
    'Consumos de 06/11 a 05/12 R$ 8.186,31 Juros do mês anterior R$ 0,00',
    'Tarifas e encargos R$ 0,00 Pagamentos e créditos devolvidos R$ 9.292,95',
    'Total da fatura de novembro R$ 2.248,35',
    'Total R$ 1.141,71',
    'Detalhes de consumo',
    'Movimentações na fatura',
    'Data Movimentações Valor em R$',
    '10/11 Pagamento da fatura de novembro/2026 R$ 2.248,35',
    '16/11 Reembolso MERCADOLIVRE*MERCADOLIVRE R$ 7.044,60',
    'Cartão Visa [************8825]',
    'Data Movimentações Valor em R$',
    '06/09 MERCADOLIVRE*MERCADOLIVRE Parcela 3 de 5 R$ 7,67',
    '06/09 MERCADOLIVRE*MERCADOLI Parcela 3 de 5 R$ 30,02',
    '09/09 MERCADOLIVRE*MERCADOLIVRE Parcela 3 de 5 R$ 57,58',
    '12/09 Steam Parcela 3 de 3 R$ 15,99',
    '16/09 MP *MERCADOLIVRE Parcela 3 de 10 R$ 95,89',
    '10/10 MERCADOLIVRE*MERCADOLIVRE Parcela 2 de 5 R$ 15,83',
    '10/10 MERCADOLIVRE*MERCADOLIVRE Parcela 2 de 2 R$ 20,49',
    '11/11 MP*ALIEXPRESS Parcela 1 de 12 R$ 55,36',
    '11/11 MERCADOLIVRE*MERCADOLIVRE Parcela 1 de 18 R$ 393,39',
    ...Array.from({ length: 17 }, (_, i) => `11/11 MERCADOLIVRE*MERCADOLIVRE Parcela ${i + 2} de 18 R$ 393,33`),
    '16/11 MERCADOLIVRE*MERCADOLI Parcela 1 de 4 R$ 52,24',
    '19/11 MERCADOLIVRE*MERCADOLIVRE Parcela 1 de 4 R$ 46,24',
    '01/05 MP*NOVAEDUCACAOLTDA Parcela 8 de 12 R$ 24,75',
    '15/05 LITE *VivoEasyAnual Parcela 7 de 12 R$ 30,00',
    'Total R$ 7.532,06',
    'Cartão Visa [************3914]',
    'Data Movimentações Valor em R$',
    '10/09 GAL Parcela 3 de 4 R$ 555,25',
    '17/03 PRIMAVERA MOVEIS Parcela 9 de 10 R$ 99,00',
    'Total R$ 654,25',
    'Parcele a fatura do seu Cartão de Crédito Mercado Pago',
    '1 + [2]x R$ 416,59 1 + [3]x R$ 325,66',
    'Total: R$ 833,18 Total: R$ 976,98',
    'Limite utilizado R$ 3.917,50',
    'Limite disponível R$ 7.302,50'
  ].join('\n');
  const { cardId, items, credits, invoiceMonth } = parseInvoiceText(texto, 'fatura-cartao-mercado-pago-2026-12.pdf', cards);
  assert.equal(cardId, 'mp');
  assert.equal(invoiceMonth, '2026-12');
  // 15 gastos: 14 compras + a compra 18x colapsada e abatida do reembolso
  assert.equal(items.length, 15);
  const soma = items.reduce((acc, i) => acc + i.installmentCents, 0);
  assert.equal(soma, 114171); // R$ 1.141,71 = total a pagar da fatura
  assert.ok(!items.some((i) => /reembolso|estorno|devolu/i.test(i.what)));
  // O crédito foi aplicado na compra: não sobra crédito separado na prévia
  assert.equal(credits.length, 0);
  const ml18 = items.filter((i) => i.what === 'MERCADOLIVRE*MERCADOLIVRE' && i.date === '11/11');
  assert.equal(ml18.length, 1); // as 18 linhas viraram um único gasto
  assert.equal(ml18[0].totalCents, 3540); // R$ 35,40 líquidos em dez/2026
  assert.equal(ml18[0].totalInstallments, 1);
  assert.equal(ml18[0].currentInstallment, 1);
  assert.equal(ml18[0].installmentCents, 3540);
  assert.equal(ml18[0].refundCents, 704460); // R$ 7.044,60 abatidos
  assert.equal(ml18[0].refundTotalCents, 708000); // total da compra R$ 7.080,00
  const gal = items.find((i) => i.what === 'GAL');
  assert.equal(gal.currentInstallment, 3);
  assert.equal(gal.totalInstallments, 4);
  assert.equal(gal.installmentCents, 55525);
  // Reconciliação: importando como o app faz, dezembro fecha no total da
  // fatura e o restante a pagar não explode (antes: R$ 71.083,73).
  const imported = items.map((item, n) => ({
    id: `pdf-${n}`,
    what: item.what,
    amountCents: item.totalCents,
    paymentMethod: 'credit',
    cardId,
    installments: item.totalInstallments,
    startMonth: invoiceStartMonth(invoiceMonth, item.currentInstallment),
    purchaseDate: null,
    invoiceDate: item.date || null
  }));
  const s = summarize({
    fixedExpenses: [], expenses: imported, cards,
    salaryCents: 254462, viewMonth: '2026-12', nowMonth: '2026-12'
  });
  assert.equal(s.monthlyInstallments, 114171); // dez/2026 líquido
  assert.equal(s.remainingAccumulated, 385862); // R$ 3.858,62, sem as 18x fantasmas
  assert.equal(s.cardUsage.mp, 385862);
});

test('leitor de fatura: linhas 1/N..N/N da mesma compra viram um único gasto', () => {
  const cards = [{ id: 'mp', name: 'Mercado Pago' }];
  const texto = [
    'Detalhes de consumo',
    ...Array.from({ length: 12 }, (_, i) => `10/01 LOJA DOZE Parcela ${i + 1} de 12 R$ 100,00`),
    '10/01 LOJA CINCO Parcela 2 de 5 R$ 50,00',
    '10/01 LOJA CINCO Parcela 3 de 5 R$ 50,00',
    '10/01 PADARIA R$ 7,70',
    '10/01 PADARIA R$ 7,70'
  ].join('\n');
  const { items } = parseInvoiceText(texto, 'fatura.pdf', cards);
  // 1 (12x colapsada) + 2 (conjunto incompleto 2/5 e 3/5, sem colapso) + 2 (à vista duplicadas)
  assert.equal(items.length, 5);
  const doze = items.find((i) => i.what === 'LOJA DOZE');
  assert.equal(doze.totalInstallments, 12);
  assert.equal(doze.currentInstallment, 1);
  assert.equal(doze.installmentCents, 10000);
  assert.equal(doze.totalCents, 120000); // soma das 12 linhas
  assert.equal(doze.collapsed, true);
  const cinco = items.filter((i) => i.what === 'LOJA CINCO');
  assert.equal(cinco.length, 2); // conjunto incompleto não colapsa
  assert.deepEqual(cinco.map((i) => i.currentInstallment).sort(), [2, 3]);
  const padaria = items.filter((i) => i.what === 'PADARIA');
  assert.equal(padaria.length, 2); // à vista idênticas não são a mesma compra parcelada
});

test('leitor de fatura: reembolso quase total abate a compra; parcial não abate', () => {
  const cards = [{ id: 'mp', name: 'Mercado Pago' }];
  const texto = [
    'Detalhes de consumo',
    '05/02 COMPRA SEIS Parcela 1 de 6 R$ 100,00',
    '06/02 REEMBOLSO COMPRA SEIS R$ 590,00',
    '07/02 COMPRA DOIS Parcela 1 de 2 R$ 50,00',
    '08/02 ESTORNO COMPRA DOIS R$ 25,00',
    '09/02 COMPRA CHEIA R$ 200,00',
    '10/02 REEMBOLSO COMPRA CHEIA R$ 200,00'
  ].join('\n');
  const { items, credits } = parseInvoiceText(texto, 'fatura.pdf', cards);
  // COMPRA SEIS: reembolso de 98% abate o total -> sobra R$ 10,00 em 1x
  const seis = items.find((i) => i.what === 'COMPRA SEIS');
  assert.equal(seis.totalCents, 1000);
  assert.equal(seis.totalInstallments, 1);
  assert.equal(seis.installmentCents, 1000);
  assert.equal(seis.refundCents, 59000);
  assert.equal(seis.refundTotalCents, 60000);
  // COMPRA DOIS: reembolso de 50% é parcial -> o plano continua e o crédito fica só na prévia
  const dois = items.find((i) => i.what === 'COMPRA DOIS');
  assert.equal(dois.totalCents, 10000);
  assert.equal(dois.totalInstallments, 2);
  // COMPRA CHEIA: reembolso de 100% -> o gasto some, mas o crédito continua listado
  assert.equal(items.some((i) => i.what === 'COMPRA CHEIA'), false);
  assert.equal(items.length, 2);
  assert.equal(credits.length, 2);
  assert.equal(credits.reduce((a, c) => a + c.amountCents, 0), 22500); // 25 + 200
});

test('leitor de fatura: estorno e valor negativo viram crédito, não gasto', () => {
  const cards = [{ id: 'mp', name: 'Mercado Pago' }];
  const texto = [
    'Detalhes de consumo',
    'Movimentações na fatura',
    '10/12 LOJA EXEMPLO R$ 100,00',
    '11/12 ESTORNO LOJA EXEMPLO R$ 100,00',
    '12/12 COMPRA QUALQUER - R$ 50,00',
    '13/12 DEVOLUÇÃO MERCADO LIVRE R$ 25,00'
  ].join('\n');
  const { items, credits } = parseInvoiceText(texto, 'fatura.pdf', cards);
  // LOJA EXEMPLO foi 100% estornada: o gasto some da importação (nada a
  // dever) e o estorno continua listado como crédito para conferência
  assert.equal(items.length, 0);
  assert.equal(credits.length, 3);
  assert.equal(credits.reduce((a, c) => a + c.amountCents, 0), 17500); // 100 + 50 + 25
  assert.ok(credits.every((c) => typeof c.date === 'string' && c.date.length > 0));
});

test('limite do cartão: gasto acima do disponível é barrado, editar ignora o valor antigo', () => {
  const card = { id: 'c1', name: 'Nubank', limitCents: 200000 };
  const expenses = [
    { id: 'e1', amountCents: 150000, installments: 1, startMonth: '2026-11', paymentMethod: 'credit', cardId: 'c1' }
  ];
  // R$ 2.000 de limite - R$ 1.500 em uso = R$ 500 disponíveis
  assert.equal(availableLimitCents(card, expenses, '2026-11'), 50000);
  assert.equal(creditLimitError(card, expenses, '2026-11', 50000), '');
  assert.ok(creditLimitError(card, expenses, '2026-11', 50001).includes('500,00'));
  assert.ok(creditLimitError(card, expenses, '2026-11', 100000).includes('Nubank'));
  // Ao editar o próprio gasto, o valor antigo não conta: dá para manter R$ 1.500
  assert.equal(creditLimitError(card, expenses, '2026-11', 150000, 'e1'), '');
  assert.ok(creditLimitError(card, expenses, '2026-11', 200001, 'e1').includes('2.000,00'));
  // Débito/Pix não passam por aqui (o chamador só valida crédito); sem cartão não há erro
  assert.equal(creditLimitError(null, expenses, '2026-11', 999999), '');
  assert.equal(creditLimitError(card, expenses, '2026-11', 0), '');
});

test('relatórios: gastos por categoria e evolução dos últimos 6 meses', () => {
  const cards = [{ id: 'c1', name: 'Nubank' }];
  const expenses = [
    { id: 'e1', amountCents: 10000, installments: 1, startMonth: '2026-11', paymentMethod: 'pix', cardId: null, category: 'Alimentação' },
    { id: 'e2', amountCents: 30000, installments: 3, startMonth: '2026-11', paymentMethod: 'credit', cardId: 'c1', category: 'Compras' },
    { id: 'e3', amountCents: 5000, installments: 1, startMonth: '2026-10', paymentMethod: 'pix', cardId: null, category: 'Alimentação' }
  ];
  const fixed = [{ id: 'f1', amountCents: 20000, paidMonths: [] }];
  const base = { fixedExpenses: fixed, expenses, cards, salaryCents: 0, nowMonth: '2026-11' };
  const visible = summarize({ ...base, viewMonth: '2026-11' }).visible;
  const byCat = spendingByCategory(visible);
  assert.equal(byCat.length, 2);
  assert.equal(byCat[0].category, 'Alimentação'); // 10.000 no mês (e3 é de outubro)
  assert.equal(byCat[0].cents, 10000);
  assert.equal(byCat[1].category, 'Compras'); // parcela 1/3 de 30.000
  assert.equal(byCat[1].cents, 10000);
  const months = monthlyTotals({ ...base, toMonth: '2026-11', count: 3 });
  assert.equal(months.length, 3);
  assert.equal(months[0].month, '2026-09');
  assert.equal(months[2].month, '2026-11');
  assert.equal(months[2].fixed, 20000);
  assert.equal(months[2].installments, 20000); // novembro: e1 à vista + parcela 1/3 de e2
  assert.equal(months[2].total, 40000);
  assert.equal(months[1].installments, 5000); // outubro: o gasto à vista e3 (R$ 50,00)
  assert.equal(months[1].total, 25000); // fixas + e3
});

test('leitor de fatura: datas não viram parcelas e nada é inventado', () => {
  const cards = [{ id: 'n', name: 'Nubank' }, { id: 'i', name: 'Itau' }];
  const texto = [
    'Itaú fatura',
    '15/03 LOJA TESTE 03/10 123,45',
    '03/12 PADARIA CENTRAL 12,50',
    '15 MAR Mercado Livre - Parcela 2/5 R$ 50,00',
    'Pagamento recebido -500,00',
    'Total da fatura R$ 900,00',
    '10/03 ESTORNO LOJA -20,00'
  ].join('\n');
  const { cardId, items } = parseInvoiceText(texto, 'fatura.pdf', cards);
  assert.equal(cardId, 'i');
  assert.equal(items.length, 3);
  assert.equal(items[0].what, 'LOJA TESTE');
  assert.equal(items[0].currentInstallment, 3);
  assert.equal(items[0].totalInstallments, 10);
  assert.equal(items[0].installmentCents, 12345);
  assert.equal(items[0].totalCents, 123450);
  assert.equal(items[1].totalInstallments, 1); // "03/12" era data
  assert.equal(items[2].currentInstallment, 2);
  assert.equal(parseInvoiceText('', 'x.pdf', cards).items.length, 0);
});

test('mês da fatura: detectado no texto do PDF, com armadilhas do mês anterior', () => {
  const dez2026 = new Date(2026, 11, 10); // 10/dez/2026 (mês exibido seria dezembro)
  // "fatura de novembro" vale; pagamento e total da fatura de outubro não valem
  assert.equal(detectInvoiceMonth('Olá, Andrey\nEssa é sua fatura de novembro\nVence em 10/11/2026', dez2026), '2026-11');
  assert.equal(detectInvoiceMonth('Pagamento da fatura de outubro/2026 R$ 2.680,48', dez2026), null);
  assert.equal(detectInvoiceMonth('Total da fatura de outubro R$ 2.680,48', dez2026), null);
  assert.equal(detectInvoiceMonth('Essa é sua fatura de novembro de 2025', dez2026), '2025-11');
  // Sem ano: usa o ano atual, voltando um ano quando o mês ficaria no futuro
  assert.equal(detectInvoiceMonth('Essa é sua fatura de dezembro', new Date(2027, 0, 5)), '2026-12');
  assert.equal(detectInvoiceMonth('Essa é sua fatura de novembro', dez2026), '2026-11');
  // Outras fontes: emissão, período de consumo e vencimento
  assert.equal(detectInvoiceMonth('Emitida em: 06/11/2026', dez2026), '2026-11');
  assert.equal(detectInvoiceMonth('Consumos de 06/10 a 05/11', dez2026), '2026-11');
  assert.equal(detectInvoiceMonth('Consumos de 06/10/2026 a 05/11/2026', dez2026), '2026-11');
  assert.equal(detectInvoiceMonth('Vencimento 10/11/2026', dez2026), '2026-11');
  assert.equal(detectInvoiceMonth('Vence em 10/11/2026', dez2026), '2026-11');
  // Sem nenhum sinal: null (o chamador usa o mês exibido como fallback)
  assert.equal(detectInvoiceMonth('Total R$ 100,00\nLimite utilizado R$ 50,00', dez2026), null);
  assert.equal(detectInvoiceMonth('', dez2026), null);
  assert.equal(monthShort('2026-11'), 'nov/2026');
});

test('fatura: parcelas contam a partir do mês da fatura, não do mês exibido', () => {
  const cards = [{ id: 'mp', name: 'Mercado Pago' }];
  const texto = [
    'Essa é sua fatura de novembro de 2026',
    'Detalhes de consumo',
    '10/09 GAL Parcela 2 de 4 R$ 555,25',
    '09/09 MERCADOLIVRE Parcela 2 de 2 R$ 839,00',
    '11/11 PG *KEOTO Parcela 12 de 12 R$ 205,83',
    '10/10 MILLY CAKE R$ 37,00'
  ].join('\n');
  const { invoiceMonth, items } = parseInvoiceText(texto, 'fatura.pdf', cards);
  assert.equal(invoiceMonth, '2026-11');
  assert.equal(items.length, 4);
  // Mês da 1ª parcela: a parcela indicada cai no mês da fatura
  const start = (item) => invoiceStartMonth(invoiceMonth, item.currentInstallment);
  const gal = items.find((i) => i.what === 'GAL');
  assert.equal(start(gal), '2026-10'); // 2/4: 1ª em out, 2ª em nov, 3ª em dez, 4ª em jan
  const ml = items.find((i) => i.what === 'MERCADOLIVRE');
  assert.equal(start(ml), '2026-10'); // 2/2: 1ª em out, 2ª em nov
  const keoto = items.find((i) => i.what.startsWith('PG *KEOTO'));
  assert.equal(start(keoto), '2025-12'); // 12/12: 1ª em dez/2025
  const milly = items.find((i) => i.what === 'MILLY CAKE');
  assert.equal(start(milly), '2026-11'); // à vista: cai no mês da fatura
  // E no mês da fatura, a parcela corrente é a indicada no PDF
  for (const item of items) {
    const state = expenseState(
      { amountCents: item.totalCents, installments: item.totalInstallments, startMonth: start(item) },
      '2026-11'
    );
    assert.equal(state.currentInstallment, item.currentInstallment);
    assert.equal(state.monthlyChargeCents, item.installmentCents);
  }
  // Parcela 2/4 em nov/2026: 3ª em dez/2026 e 4ª em jan/2027
  const galExp = { amountCents: gal.totalCents, installments: 4, startMonth: '2026-10' };
  assert.equal(expenseState(galExp, '2026-12').currentInstallment, 3);
  assert.equal(expenseState(galExp, '2027-01').currentInstallment, 4);
  assert.equal(expenseState(galExp, '2027-02').status, 'paid');
});

test('cadastro: só e-mail de provedor conhecido', () => {
  // Provedores conhecidos passam
  assert.equal(isAllowedEmailDomain('fulano@gmail.com'), true);
  assert.equal(isAllowedEmailDomain('FULANO@GMAIL.COM'), true);
  assert.equal(isAllowedEmailDomain('  fulano@outlook.com.br  '), true);
  assert.equal(isAllowedEmailDomain('fulano@hotmail.com'), true);
  assert.equal(isAllowedEmailDomain('fulano@live.com'), true);
  assert.equal(isAllowedEmailDomain('fulano@yahoo.com.br'), true);
  assert.equal(isAllowedEmailDomain('fulano@icloud.com'), true);
  assert.equal(isAllowedEmailDomain('fulano@proton.me'), true);
  assert.equal(isAllowedEmailDomain('fulano@uol.com.br'), true);
  // Domínio inventado ou temporário não passa
  assert.equal(isAllowedEmailDomain('teste@falso.com'), false);
  assert.equal(isAllowedEmailDomain('teste@qualquercoisa.xyz'), false);
  assert.equal(isAllowedEmailDomain('teste@exemplo.com'), false);
  assert.equal(isAllowedEmailDomain('teste@10minutemail.com'), false);
  assert.equal(isAllowedEmailDomain('teste@tempmail.com'), false);
  assert.equal(isAllowedEmailDomain('sem-arroba'), false);
  assert.equal(isAllowedEmailDomain(''), false);
  assert.equal(isAllowedEmailDomain(null), false);
});
