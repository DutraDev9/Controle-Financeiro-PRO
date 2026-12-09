import test from 'node:test';
import assert from 'node:assert/strict';
import {
  formatInputCurrency, centsToMasked, parseMaskedToCents, formatBRL, maskedPreview,
  ym, addMonths, diffMonths, installmentAt, paidBefore, firstInvoiceMonth,
  expenseState, summarize, migrateLegacy, sanitizeFinance, parseInvoiceText, emptyFinance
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
