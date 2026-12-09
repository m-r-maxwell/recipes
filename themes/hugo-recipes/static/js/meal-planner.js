'use strict';

// Keep these functions DOM-free for the planner regression tests.
const METRICS = ['calories', 'protein', 'carbs', 'fat'];
const DIETARY_TAGS = /^(?:gluten-free|dairy-free|egg-free|nut-free|peanut-free|soy-free|vegan|vegetarian|pescatarian|halal|kosher)$/i;

function known(value) {
  return typeof value === 'number' && Number.isFinite(value) && value >= 0;
}

function parseMacros(content, structured) {
  const result = Object.fromEntries(METRICS.map(key => [key, null]));
  // Front matter nutrition is authoritative and defined as per serving.
  if (structured && typeof structured === 'object' && !Array.isArray(structured)) {
    if (structured.basis && structured.basis !== 'per-serving') return result;
    for (const key of METRICS) {
      if (known(structured[key])) result[key] = structured[key];
    }
    return result;
  }

  // Legacy pages use human-readable headers before Ingredients. Do not look in
  // search summaries, ingredients, instructions, or notes for nutrient values.
  const [prefix] = String(content || '').split(/\b(?:ingredients|instructions|directions|steps)\b/i, 1);
  const block = prefix.slice(0, 800).replace(/\u00a0/g, ' ');
  if (/\b(?:whole batch|half the batch|entire (?:recipe|batch)|per batch|total calories|with broth|with eggs)\b/i.test(block)) return result;

  // Match whole numeric tokens. A range is not a point estimate; a decimal or
  // thousands separator cannot lead to a substring match.
  const num = '(?:\\d{1,3}(?:,\\d{3})+|\\d+)(?:\\.\\d+)?';
  const left = '(?<![\\d.,+\\-±–—])';
  const right = '(?!\\d|[.,]\\d|\\s*(?:[-–—]|to)\\s*\\d)';
  const number = left + '(' + num + ')' + right;
  const labels = { calories: 'calories?|cals?|kcal', protein: 'protein', carbs: 'carbs?|carbohydrates?', fat: 'fat' };
  for (const key of METRICS) {
    const label = '(?:' + labels[key] + ')';
    const unit = key === 'calories' ? '(?:\\s*(?:kcal|cals?|calories?)\\b)?' : '(?:\\s*g\\b)?';
    const suffix = key === 'calories' ? '\\s*' : '\\s*g\\s*';
    const before = new RegExp(number + suffix + '\\b' + label + '\\b(?!\\s*:|[\\s-]+(?:free|powder)\\b)', 'gi');
    const after = new RegExp('\\b' + label + '\\b\\s*:\\s*(?:[~≈]|approx(?:imately)?\\b\\.?|about\\b)?\\s*' + number + unit, 'gi');
    const values = new Set([...block.matchAll(before), ...block.matchAll(after)].filter(m => {
      return !/\d\s*(?:[-–—]|to)\s*$/i.test(block.slice(0, m.index));
    }).map(m => Number(m[1].replaceAll(',', ''))));
    if (values.size === 1) {
      const value = [...values][0];
      if (known(value)) result[key] = value;
    }
  }
  return result;
}

function matchesTags(item, selectedTags) {
  const normalize = tag => String(tag).trim().toLowerCase();
  const tags = new Set((item.tags || []).map(normalize));
  const selected = selectedTags.map(normalize);
  const dietary = selected.filter(tag => DIETARY_TAGS.test(tag));
  const ordinary = selected.filter(tag => !DIETARY_TAGS.test(tag));
  return dietary.every(tag => tags.has(tag))
    && (!ordinary.length || ordinary.some(tag => tags.has(tag)));
}

function summarize(items) {
  return Object.fromEntries(METRICS.map(key => {
    const values = items.map(item => item[key]).filter(known);
    return [key, {
      total: values.length ? values.reduce((a, b) => a + b, 0) : null,
      known: values.length
    }];
  }));
}

function parseTarget(raw, badInput = false) {
  const trimmed = String(raw).trim();
  if (badInput) return { error: 'Enter a positive whole number of calories, or leave it blank.' };
  if (!trimmed) return { value: null };
  const value = Number(trimmed);
  if (!/^\d+$/.test(trimmed) || value <= 0 || !Number.isSafeInteger(value)) {
    return { error: 'Enter a positive whole number of calories, or leave it blank.' };
  }
  return { value };
}

// Evaluate combinations without a calorie shortlist or allocating every
// combination. The serving count is at most four.
function rank(items, count, strategy, target) {
  const values = items.map(item => METRICS.map(key => known(item[key]) ? item[key] : null));
  const sums = [0, 0, 0, 0];
  const seen = [0, 0, 0, 0];
  const current = [];
  let best = [];
  let bestPrimary = Infinity;
  let bestSecondary = Infinity;
  let bestTertiary = Infinity;
  function visit(start, remaining) {
    if (remaining === 0) {
      const calories = seen[0] ? Math.abs(sums[0] - target * seen[0] / count) : Infinity;
      let primary = count - seen[0], secondary = calories, tertiary = 0;
      if (strategy === 'high-protein') {
        primary = count - seen[1];
        secondary = -sums[1];
        tertiary = calories;
      } else if (strategy === 'balanced') {
        primary = count * 4 - seen.reduce((a, b) => a + b, 0);
        const goals = [target / count, 30, 50, 20];
        const weights = [1, 2, 0.5, 0.5];
        secondary = sums.reduce((score, sum, i) => score + weights[i] * (sum - goals[i] * seen[i]) ** 2, 0);
      }
      if (!best.length || primary < bestPrimary ||
          (primary === bestPrimary && (secondary < bestSecondary ||
          (secondary === bestSecondary && tertiary < bestTertiary)))) {
        [bestPrimary, bestSecondary, bestTertiary] = [primary, secondary, tertiary];
        best = current.map(index => items[index]);
      }
      return;
    }

    for (let i = start; i <= values.length - remaining; i++) {
      const before = sums.slice();
      current.push(i);
      for (let j = 0; j < values[i].length; j++) {
        if (values[i][j] !== null) { seen[j]++; sums[j] += values[i][j]; }
      }
      visit(i + 1, remaining - 1);
      current.pop();
      for (let j = 0; j < values[i].length; j++) {
        if (values[i][j] !== null) seen[j]--;
        sums[j] = before[j];
      }
    }
  }
  if (count > 0) visit(0, count);
  return best;
}

function generatePlan(items, { tags = [], count = 1, strategy = 'closest', target = null } = {}) {
  const matching = items.filter(item => matchesTags(item, tags));
  const pool = target === null ? matching : matching.filter(item => known(item.calories));
  const size = Math.min(count, pool.length);
  const chosen = rank(pool, size, strategy, target === null ? 600 * size : target);
  let status = '';
  if (!matching.length) status = 'No recipes match the selected tags.';
  else if (!pool.length) status = 'Matching recipes don’t have per-serving calories for a calorie target.';
  else if (size < count) status = 'Only ' + size + ' of ' + count + ' requested meals could be filled' +
    (target === null ? ' with these tags.' : ' with these tags and known calories.');
  return { chosen, totals: summarize(chosen), status };
}

const displayNumber = new Intl.NumberFormat('en-US', {maximumFractionDigits: 2});
const formatNumber = (value, unit) => known(value) ? displayNumber.format(value) + unit : 'unknown';

async function initializePlanner() {
  const form = document.getElementById('planner-controls');
  if (!form) return;
  const tagList = document.getElementById('planner-tags-list');
  const button = document.getElementById('planner-generate');
  const input = document.getElementById('planner-calories');
  const status = document.getElementById('planner-status');
  const selections = document.getElementById('planner-list');
  const totals = document.getElementById('planner-totals');

  try {
    const response = await fetch(form.dataset.indexUrl);
    if (!response.ok) throw new Error('Meal data: HTTP ' + response.status);
    const data = await response.json();
    const items = data.filter(item => item.section === 'recipes').map(item => ({
      title: item.title,
      url: item.url,
      tags: item.tags || [],
      ...parseMacros(item.content, item.nutrition)
    }));
    const tags = [...new Set(items.flatMap(item => item.tags))].sort();

    for (const tag of tags) {
      const label = document.createElement('label');
      label.className = 'planner-tag';
      const check = document.createElement('input');
      check.type = 'checkbox';
      check.value = tag;
      label.append(check, document.createTextNode(' ' + tag));
      tagList.appendChild(label);
    }
    button.disabled = false;
    status.textContent = '';

    form.addEventListener('submit', event => {
      event.preventDefault();
      // Clear both panels before every attempt, including validation failures.
      selections.replaceChildren();
      totals.replaceChildren();
      status.textContent = '';
      input.removeAttribute('aria-invalid');
      const target = parseTarget(input.value, input.validity.badInput);
      if (target.error) {
        status.textContent = target.error;
        input.setAttribute('aria-invalid', 'true');
        input.focus();
        return;
      }
      const count = Number(document.getElementById('planner-count').value);
      const strategy = document.getElementById('planner-strategy').value;
      const selected = Array.from(tagList.querySelectorAll('input:checked'), el => el.value);
      const plan = generatePlan(items, {tags: selected, count, strategy, target: target.value});
      status.textContent = plan.status;
      if (!plan.chosen.length) return;

      for (const item of plan.chosen) {
        const li = document.createElement('li');
        const link = document.createElement('a');
        link.href = item.url;
        link.textContent = item.title;
        li.append(link, document.createTextNode(' - ' + item.tags.join(', ')), document.createElement('br'));
        li.append(document.createTextNode(
          'Calories: ' + formatNumber(item.calories, '') + ' | Protein: ' + formatNumber(item.protein, 'g') +
          ' | Carbs: ' + formatNumber(item.carbs, 'g') + ' | Fat: ' + formatNumber(item.fat, 'g')
        ));
        selections.appendChild(li);
      }

      const labels = ['Calories', 'Protein', 'Carbs', 'Fat'];
      const totalText = METRICS.map((key, i) => {
        const {total, known: dataCount} = plan.totals[key];
        const amount = formatNumber(total, i ? 'g' : '');
        const partial = dataCount > 0 && dataCount < plan.chosen.length ?
          ' (partial: ' + dataCount + ' of ' + plan.chosen.length + ' meals)' : '';
        return labels[i] + ': ' + amount + partial;
      });
      totals.textContent = totalText.join(' | ');
      if (!plan.status) status.textContent = plan.chosen.length + ' ' +
        (plan.chosen.length === 1 ? 'meal selected.' : 'meals selected.');
    });
  } catch (error) {
    status.textContent = 'Could not load meal data. Reload the page to try again.';
    console.error('Meal planner:', error);
  }
}

if (typeof document !== 'undefined') {
  document.addEventListener('DOMContentLoaded', initializePlanner);
}
if (typeof module !== 'undefined' && module.exports) {
  module.exports = {generatePlan, matchesTags, parseMacros, parseTarget, summarize};
}
