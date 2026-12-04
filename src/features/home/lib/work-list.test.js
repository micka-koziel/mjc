import { describe, it, expect } from 'vitest';
import { buildWorkList, freshnessPoints, isImportantSender, threadAwaitsReply, PRIORITY_RULES } from './work-list';
import { groupByThread } from '@/features/mailbox/lib/threads';
import { buildDemoMessages, buildDemoTodos } from '@/services/demo/demo-data';

const NOW = Date.parse('2026-11-16T12:00:00Z');

describe('work-list (règle provisoire)', () => {
  const threads = groupByThread(buildDemoMessages(NOW));
  const todos = buildDemoTodos(NOW);
  const list = buildWorkList({ threads, todos, now: NOW });

  it('ne garde que les fils dont le dernier message est entrant, en boîte de réception', () => {
    const keys = list.filter((i) => i.kind === 'email').map((i) => i.thread.threadId);
    expect(keys).toContain('t-dupont');
    expect(keys).not.toContain('t-transport'); // on a répondu en dernier
    expect(keys).not.toContain('t-news'); // newsletter
    expect(keys).not.toContain('t-spam-1');
    expect(keys).not.toContain('t-trash');
  });

  it('écarte un mail supprimé par une règle « sans sommation »', () => {
    const msgs = buildDemoMessages(NOW).map((m) => (m.threadId === 't-dupont' ? { ...m, auto_discard: true } : m));
    const keys = buildWorkList({ threads: groupByThread(msgs), todos: [], now: NOW })
      .filter((i) => i.kind === 'email')
      .map((i) => i.thread.threadId);
    expect(keys).not.toContain('t-dupont');
  });

  it('classe un mail récent avec action avant un mail ancien', () => {
    const order = list.filter((i) => i.kind === 'email').map((i) => i.thread.threadId);
    expect(order.indexOf('t-dupont')).toBeLessThan(order.indexOf('t-candidat'));
  });

  it('ajoute les tâches échues (ponctuelle du jour, récurrentes) mais pas les futures ni les faites', () => {
    const ids = list.filter((i) => i.kind === 'todo').map((i) => i.todo.id);
    expect(ids).toContain('todo-devis');
    expect(ids).not.toContain('todo-stock');
    expect(ids).not.toContain('todo-vitrine');
  });

  it('expose ses règles (aucune règle cachée)', () => {
    expect(freshnessPoints(0)).toBe(PRIORITY_RULES.fresh.d0);
    expect(freshnessPoints(30)).toBe(PRIORITY_RULES.fresh.d22plus);
    expect(threadAwaitsReply({ messages: [] })).toBe(false);
  });

  it('reconnaît un expéditeur important par son nom ou son adresse, sans accents ni casse', () => {
    expect(isImportantSender('Annie Dô <annie@exemple.fr>', ['annie do'])).toBe(true);
    expect(isImportantSender('bastien.frappart@exemple.fr', ['frappart'])).toBe(true);
    expect(isImportantSender('Jean <jean@exemple.fr>', ['annie do'])).toBe(false);
    expect(isImportantSender('Do <x@y.fr>', ['do'])).toBe(false); // clé trop courte : ignorée
  });

  it('remonte les expéditeurs importants et les messages jugés prioritaires par l’IA', () => {
    const candidat = threads.find((t) => t.threadId === 't-candidat');
    const from = candidat.messages[candidat.messages.length - 1].from;
    const boosted = buildWorkList({ threads, todos, now: NOW, importantSenders: [from.toLowerCase()] });
    const item = boosted.find((i) => i.key === 'email:t-candidat');
    const base = list.find((i) => i.key === 'email:t-candidat');
    expect(item.score - base.score).toBe(PRIORITY_RULES.levelWeights.important);
    expect(item.reasons).toContain('expéditeur important');

    const urgentThreads = threads.map((t) =>
      t.threadId !== 't-candidat'
        ? t
        : { ...t, messages: t.messages.map((m, i, arr) => (i === arr.length - 1 ? { ...m, analysis: { ...m.analysis, urgent: true, urgentReason: 'réclamation' } } : m)) }
    );
    const u = buildWorkList({ threads: urgentThreads, todos, now: NOW }).find((i) => i.key === 'email:t-candidat');
    expect(u.score - base.score).toBe(PRIORITY_RULES.urgentBonus);
    expect(u.reasons).toContain('prioritaire : réclamation');
  });

  it('applique les réglages de l’utilisatrice : niveaux, mots-clés, exclusions, nombre', async () => {
    const { normalizePriorities } = await import('@/features/settings/lib/assistant-settings');
    const candidat = threads.find((t) => t.threadId === 't-candidat');
    const last = candidat.messages[candidat.messages.length - 1];
    const base = list.find((i) => i.key === 'email:t-candidat');
    const low = buildWorkList({ threads, todos, now: NOW, rules: normalizePriorities({ senders: [{ match: last.from, level: 'low' }] }) })
      .find((i) => i.key === 'email:t-candidat');
    expect(low.score - base.score).toBe(-25);
    expect(low.reasons).toContain('expéditeur bas de liste');
    const word = (last.subject || '').split(/\s+/).find((w) => w.length >= 4).toLowerCase();
    const kw = buildWorkList({ threads, todos, now: NOW, rules: normalizePriorities({ keywords: [word], keywordBonus: 7 }) })
      .find((i) => i.key === 'email:t-candidat');
    expect(kw.score - base.score).toBe(7);
    const few = buildWorkList({ threads, todos, now: NOW, rules: normalizePriorities({ maxItems: 3 }) });
    expect(few).toHaveLength(3);
    const withNews = buildWorkList({ threads, todos, now: NOW, rules: normalizePriorities({ excludedCategories: ['spam'] }) });
    expect(withNews.some((i) => i.key === 'email:t-news')).toBe(true);
  });
});

describe('demandes de l’équipe commerciale', () => {
  const NOW = Date.parse('2026-11-29T18:00:00Z');
  const req = { threadId: 'r1', client: 'INSTI 7', actor: 'Laura Passa', text: 'Carine vous enverra la facture.', at: NOW - 3600000 };
  it('entrent dans la liste, avec leur raison', () => {
    const list = buildWorkList({ threads: [], todos: [], now: NOW, teamRequests: [req] });
    expect(list).toHaveLength(1);
    expect(list[0]).toMatchObject({ kind: 'team', key: 'team:r1' });
    expect(list[0].reasons).toContain('annoncé au client par Laura');
  });
  it('disparaissent une fois transformées en tâche', () => {
    const list = buildWorkList({ threads: [], todos: [{ id: 't', text: 'x', source_thread_id: 'r1', done: false, todo_kind: 'Ponctuel', due_date: '2026-12-31' }], now: NOW, teamRequests: [req] });
    expect(list.find((i) => i.kind === 'team')).toBeUndefined();
  });
});

describe('e-mails qui attendent l’action de la titulaire (retour de Carine)', () => {
  const NOW = Date.parse('2026-12-03T08:00:00Z');
  const mkThread = (id, msg) => ({ threadId: id, count: 1, messages: [{ id, threadId: id, labels: ['INBOX'], receivedAt: NOW - 3600000, subject: id, from: 'X <x@y.fr>', ...msg }] });
  const me = 'carine@mjc.fr';
  it('écarte ce qui revient à quelqu’un d’autre ou où elle n’est qu’en copie', () => {
    const threads = [
      mkThread('pour-moi', { to: ['Carine <carine@mjc.fr>'], analysis: { category: 'action', forOwner: true } }),
      mkThread('pas-pour-moi', { to: ['Carine <carine@mjc.fr>'], analysis: { category: 'info', forOwner: false } }),
      mkThread('en-copie', { to: ['client@z.fr'], cc: ['carine@mjc.fr'], analysis: { category: 'action' } }),
      mkThread('en-copie-mais-a-faire', { to: ['client@z.fr'], cc: ['carine@mjc.fr'], analysis: { category: 'action', forOwner: true } }),
    ];
    const keys = buildWorkList({ threads, now: NOW, ownerAddress: me }).map((i) => i.key);
    expect(keys.sort()).toEqual(['email:en-copie-mais-a-faire', 'email:pour-moi']);
  });
});
