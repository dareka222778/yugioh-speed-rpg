'use strict';

const fs = require('node:fs');
const path = require('node:path');

const CARD_ID = /^\d{8}$/;
const STRUCTURED_CARD_KEYS = new Set(['id', 'cardId', 'cardID', 'card_id', 'passcode']);

function addStructuredIds(value, ids) {
  if (typeof value === 'string') {
    if (CARD_ID.test(value)) ids.add(value);
    return;
  }
  if (!value || typeof value !== 'object') return;
  if (Array.isArray(value)) {
    for (const item of value) addStructuredIds(item, ids);
    return;
  }
  for (const [key, item] of Object.entries(value)) {
    if (STRUCTURED_CARD_KEYS.has(key) && typeof item === 'string' && CARD_ID.test(item)) {
      ids.add(item);
    } else if (item && typeof item === 'object') {
      addStructuredIds(item, ids);
    }
  }
}

function extractCardIds(reservation) {
  const ids = new Set();
  for (const key of ['cardIds', 'reservedCardIds', 'cards', 'research', 'officialCards']) {
    if (reservation && Object.hasOwn(reservation, key)) addStructuredIds(reservation[key], ids);
  }
  const scope = typeof reservation?.scope === 'string' ? reservation.scope : '';
  for (const match of scope.matchAll(/\b(\d{8})\b/g)) ids.add(match[1]);
  return [...ids].sort();
}

function describeReservation(reservation, index) {
  return {
    runId: typeof reservation?.runId === 'string' ? reservation.runId : `unknown-${index}`,
    mission: typeof reservation?.mission === 'string' ? reservation.mission : 'unknown',
    branch: typeof reservation?.branch === 'string' ? reservation.branch : null,
  };
}

function collectOverlaps(reservations, selector) {
  const groups = new Map();
  for (let index = 0; index < reservations.length; index += 1) {
    const reservation = reservations[index];
    const identity = describeReservation(reservation, index);
    for (const value of new Set(selector(reservation))) {
      if (!groups.has(value)) groups.set(value, new Map());
      groups.get(value).set(identity.runId, identity);
    }
  }
  return [...groups.entries()]
    .filter(([, owners]) => owners.size > 1)
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([value, owners]) => ({ value, reservations: [...owners.values()].sort((a, b) => a.runId.localeCompare(b.runId)) }));
}


function extractPullRequestCardIds(pullRequest) {
  const text = `${pullRequest?.title ?? ''}\n${pullRequest?.body ?? ''}`;
  return [...new Set([...text.matchAll(/\b(\d{8})\b/g)].map(match => match[1]))].sort();
}

function auditPullRequests(pullRequests, options = {}) {
  if (!Array.isArray(pullRequests)) throw new TypeError('pullRequests precisa ser um array.');
  const excluded = new Set(options.excludeHeadBranches ?? []);
  const groups = new Map();
  for (const pullRequest of pullRequests) {
    const headRefName = pullRequest?.headRefName ?? pullRequest?.head?.ref ?? null;
    if (headRefName && excluded.has(headRefName)) continue;
    const identity = {
      number: Number.isInteger(pullRequest?.number) ? pullRequest.number : null,
      title: typeof pullRequest?.title === 'string' ? pullRequest.title : 'untitled PR',
      headRefName,
      headRefOid: pullRequest?.headRefOid ?? pullRequest?.head?.sha ?? null,
    };
    for (const cardId of extractPullRequestCardIds(pullRequest)) {
      if (!groups.has(cardId)) groups.set(cardId, new Map());
      groups.get(cardId).set(identity.number ?? `${identity.title}:${identity.headRefName}`, identity);
    }
  }
  return [...groups.entries()]
    .filter(([, owners]) => owners.size > 1)
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([cardId, owners]) => ({ cardId, pullRequests: [...owners.values()].sort((a, b) => (a.number ?? 0) - (b.number ?? 0)) }));
}

function auditReservations(reservations, options = {}) {
  if (!Array.isArray(reservations)) throw new TypeError('activeReservations precisa ser um array.');
  const cardOverlaps = collectOverlaps(reservations, extractCardIds);
  const fileOverlaps = collectOverlaps(reservations, reservation =>
    Array.isArray(reservation?.reservedFiles)
      ? reservation.reservedFiles.filter(file => typeof file === 'string' && file.length > 0)
      : []
  );
  const ids = new Set(reservations.flatMap(extractCardIds));
  const pullRequestOverlaps = auditPullRequests(options.pullRequests ?? [], { excludeHeadBranches: options.excludeHeadBranches ?? [] });
  return {
    format: 1,
    advisoryOnly: true,
    requiresExplicitOwnerResolution: cardOverlaps.length > 0 || fileOverlaps.length > 0 || pullRequestOverlaps.length > 0,
    status: cardOverlaps.length > 0 || fileOverlaps.length > 0 || pullRequestOverlaps.length > 0 ? 'review-required' : 'clear',
    totals: {
      activeReservations: reservations.length,
      distinctCardIdsMentioned: ids.size,
      cardIdOverlaps: cardOverlaps.length,
      reservedFileOverlaps: fileOverlaps.length,
      pullRequestCardOverlaps: pullRequestOverlaps.length,
    },
    cardOverlaps: cardOverlaps.map(item => ({ cardId: item.value, reservations: item.reservations })),
    reservedFileOverlaps: fileOverlaps.map(item => ({ path: item.value, reservations: item.reservations })),
    pullRequestOverlaps,
    policy: {
      noAutomaticReservationRelease: true,
      noAutomaticCardCertification: true,
      noInventoryMutation: true,
      strictModeAvailable: true,
    },
  };
}

function main(argv) {
  const root = process.cwd();
  const statePath = path.join(root, 'coordination', 'state.json');
  const state = JSON.parse(fs.readFileSync(statePath, 'utf8'));
  const prsIndex = argv.indexOf('--prs-json');
  const pullRequests = prsIndex >= 0 && argv[prsIndex + 1]
    ? JSON.parse(fs.readFileSync(path.resolve(root, argv[prsIndex + 1]), 'utf8'))
    : [];
  const excludedBranches = [];
  const excludeIndex = argv.indexOf('--exclude-head-branch');
  if (excludeIndex >= 0 && argv[excludeIndex + 1]) excludedBranches.push(argv[excludeIndex + 1]);
  const report = auditReservations(state.activeReservations ?? [], { pullRequests, excludeHeadBranches: excludedBranches });
  const jsonIndex = argv.indexOf('--json');
  if (jsonIndex >= 0 && argv[jsonIndex + 1]) {
    const outputPath = path.resolve(root, argv[jsonIndex + 1]);
    fs.mkdirSync(path.dirname(outputPath), { recursive: true });
    fs.writeFileSync(outputPath, `${JSON.stringify(report, null, 2)}\n`);
  }
  process.stdout.write(`${JSON.stringify(report, null, 2)}\n`);
  if (argv.includes('--strict') && report.status !== 'clear') process.exitCode = 1;
}

if (require.main === module) main(process.argv.slice(2));

module.exports = { auditReservations, auditPullRequests, extractCardIds, extractPullRequestCardIds };
