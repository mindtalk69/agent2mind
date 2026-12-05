// Reviewer pool selection (PRD T26).
//
// Pure: reads only the task, the project's fleet lanes and the caller's
// reviewer preference. No filesystem, environment or clock access, and invalid
// input degrades to an empty pool instead of throwing.

const isObject = (value) => value !== null && typeof value === 'object' && !Array.isArray(value);
const text = (value) => (typeof value === 'string' && value.trim() ? value.trim() : null);
const countOf = (value, fallback) => (Number.isInteger(value) && value >= 0 ? value : fallback);

function agentOf(value) {
  return text(value) || (isObject(value) ? text(value.agent) : null);
}

function eligibleReviewers(lanes, implementer, { advisory = false } = {}) {
  const excluded = agentOf(implementer);
  const seen = new Set();
  const pool = [];
  for (const lane of Array.isArray(lanes) ? lanes : []) {
    if (!isObject(lane)) continue;
    if ((lane.advisory === true) !== advisory) continue;
    if (lane.enabled === false || lane.ready === false) continue;
    if (!Array.isArray(lane.capabilities) || !lane.capabilities.includes('review')) continue;
    const agent = text(lane.agent);
    if (!agent || agent === excluded || seen.has(agent)) continue;
    seen.add(agent);
    pool.push(lane);
  }
  return pool;
}

export function advisoryReviewers(lanes, implementer) {
  return eligibleReviewers(lanes, implementer, { advisory: true }).map((lane) => ({
    agent: text(lane.agent), model: text(lane.model), why: 'advisory'
  }));
}

function providerOf(lane) {
  return text(lane.provider);
}

// The lane's model family is the provider-independent fallback for diversity
// when fleet.json does not carry an explicit provider. `kimi-code/k3.1-pro`
// and `gpt-6.2-sol` fall back to `kimi` and `gpt` respectively.
function familyOf(lane) {
  const explicit = text(lane.family) || providerOf(lane);
  if (explicit) return explicit.toLowerCase();
  const model = text(lane.model);
  if (model) {
    const vendor = model.toLowerCase().split('/')[0].split(/[-_\s.]/)[0].replace(/\d+$/, '');
    if (vendor) return vendor;
  }
  return text(lane.agent)?.toLowerCase() || null;
}

// Higher is a more independent second reviewer: a different known provider
// beats only a different family, which beats a plain next lane.
function diversity(first, candidate) {
  const a = providerOf(first);
  const b = providerOf(candidate);
  if (a && b && a.toLowerCase() !== b.toLowerCase()) return 2;
  const fa = familyOf(first);
  const fb = familyOf(candidate);
  return fa && fb && fa !== fb ? 1 : 0;
}

function whyFor(lane, position, first, role) {
  if (position === 0) {
    return role && text(lane.agent) === role
      ? 'reviewer role from roles.json'
      : 'first eligible review lane';
  }
  if (position === 1) {
    const a = providerOf(first);
    const b = providerOf(lane);
    if (a && b && a.toLowerCase() !== b.toLowerCase()) {
      return `second reviewer from a different provider (${b})`;
    }
    return diversity(first, lane) > 0
      ? 'second reviewer from a different agent family'
      : 'second eligible review lane';
  }
  return 'additional eligible review lane';
}

/**
 * Pick reviewers from a project's fleet lanes.
 *
 * @param {object} input
 * @param {{impact?: string, capabilities?: string[]}} [input.task]
 * @param {object[]} [input.lanes] fleet.json lane objects
 * @param {string|{agent?: string}} [input.implementer] agent id to exclude
 * @param {string|{agent?: string}} [input.reviewerRole] preferred agent id
 * @param {number} [input.minReviewers]
 * @param {number} [input.highImpactReviewers]
 * @returns {{reviewers: {agent: string, model: string|null, why: string}[], shortfall: number, reasons: string[]}}
 */
export function pickReviewers(input = {}) {
  const options = isObject(input) ? input : {};
  const task = isObject(options.task) ? options.task : {};
  const role = agentOf(options.reviewerRole);

  const pool = eligibleReviewers(options.lanes, options.implementer);
  const security = Array.isArray(task.capabilities) && task.capabilities.includes('security');
  const needed = task.impact === 'high' || task.impactLevel === 'high' || security
    ? countOf(options.highImpactReviewers, 2)
    : countOf(options.minReviewers, 1);

  let first = null;
  if (role) first = pool.find((lane) => text(lane.agent) === role) || null;
  if (!first) first = pool[0] || null;

  const reviewers = [];
  if (first && needed > 0) reviewers.push(first);

  const remaining = pool.filter((lane) => lane !== first);
  while (reviewers.length < needed && remaining.length) {
    let pick = 0;
    if (reviewers.length === 1) {
      let best = -1;
      for (let index = 0; index < remaining.length; index += 1) {
        const score = diversity(reviewers[0], remaining[index]);
        if (score > best) {
          best = score;
          pick = index;
        }
      }
    }
    reviewers.push(remaining.splice(pick, 1)[0]);
  }

  const shortfall = Math.max(0, needed - reviewers.length);
  const reasons = shortfall > 0
    ? [`reviewer shortfall: needed ${needed}, selected ${reviewers.length} from ${pool.length} eligible review lane(s)`]
    : [];

  return {
    reviewers: reviewers.map((lane, index) => ({
      agent: text(lane.agent),
      model: text(lane.model),
      why: whyFor(lane, index, reviewers[0], role)
    })),
    shortfall,
    reasons
  };
}
