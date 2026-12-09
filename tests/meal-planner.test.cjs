'use strict';

const {describe, it} = require('node:test');
const assert = require('node:assert/strict');
const {generatePlan, matchesTags, parseMacros, parseTarget, summarize} =
  require('../themes/hugo-recipes/static/js/meal-planner.js');

describe('meal planner nutrition', () => {
  it('parses legacy Cals, label-first values, decimals, aliases and thousands', () => {
    assert.deepEqual(parseMacros('Macros 495 Cals, 43g Protein, 38g Carbs, 20g Fat per meal'),
      {calories: 495, protein: 43, carbs: 38, fat: 20});
    assert.deepEqual(parseMacros('Calories: 533kcal | Carbohydrates: 23.8g | Protein: 18.6g | Fat: 41g'),
      {calories: 533, protein: 18.6, carbs: 23.8, fat: 41});
    assert.deepEqual(parseMacros('1,600 Calories | 18.6g Protein | 23.8 g Carbs | 4.5g Fat'),
      {calories: 1600, protein: 18.6, carbs: 23.8, fat: 4.5});
  });
  it('recognizes approximate values without mistaking fat-free ingredients for macros', () => {
    assert.equal(parseMacros('Calories: approx. 612 per serving').calories, 612);
    assert.equal(parseMacros('Protein: approx 53.1g per serving').protein, 53.1);
    assert.equal(parseMacros('531 Calories | 17g Fat 4 Portions ranch salad 150g Fat Free Yogurt').fat, 17);
    assert.equal(parseMacros('200g Fat-Free Yogurt').fat, null);
    assert.equal(parseMacros('150g Protein Powder').protein, null);
  });
  it('doesn’t guess ranges, batch data, variants, or values after ingredients', () => {
    assert.equal(parseMacros('490–520 Calories').calories, null);
    assert.equal(parseMacros('Calories: 490 to 520').calories, null);
    assert.equal(parseMacros('Calories: 490-520').calories, null);
    assert.equal(parseMacros('Whole batch Calories: ~1,600 kcal | Half the batch Calories: ~800 kcal').calories, null);
    assert.equal(parseMacros('With Eggs: 520 Calories | With Broth (No Egg): 505 Calories').calories, null);
    assert.equal(parseMacros('Total Calories: 1,000 for 4 servings').calories, null);
    assert.equal(parseMacros('Ingredients: example. Steps: consider 500 Calories.').calories, null);
    assert.deepEqual(parseMacros('No calorie data provided.'), {calories: null, protein: null, carbs: null, fat: null});
  });
  it('prioritizes structured per-serving data without promoting null or batch values', () => {
    assert.deepEqual(parseMacros('999 Calories | 99g Protein', {basis: 'per-serving', calories: 500, fat: 0}),
      {calories: 500, protein: null, carbs: null, fat: 0});
    assert.equal(parseMacros('500 Calories', {basis: 'per-batch', calories: 1500}).calories, null);
  });
  it('distinguishes unknown, partial and actually zero totals', () => {
    const t = summarize([{calories: 533, fat: 0}, {calories: 515, protein: 40, fat: 4.5}, {}]);
    assert.deepEqual(t, {
      calories: {total: 1048, known: 2}, protein: {total: 40, known: 1},
      carbs: {total: null, known: 0}, fat: {total: 4.5, known: 2}
    });
    assert.deepEqual(summarize([{fat: 0}]).fat, {total: 0, known: 1});
  });
});

describe('meal planner selections', () => {
  const soup = {title: 'Sausage Potato Soup', tags: ['Sausage'], calories: 533, protein: 18.6};
  const safe = {title: 'Gluten-Free Sausage', tags: ['Gluten-Free', 'Sausage'], calories: 515, protein: 40};
  const bowl = {title: 'Rice Bowl', tags: ['Gluten-Free', 'Beef'], calories: 680, protein: 52};
  it('requires every dietary tag and permits any of the other tags', () => {
    assert.equal(matchesTags(soup, ['Gluten-Free', 'Sausage']), false);
    assert.equal(matchesTags(bowl, ['Gluten-Free', 'Sausage']), false);
    assert.equal(matchesTags(bowl, ['gluten-free', 'Sausage', 'Beef']), true);
    assert.equal(matchesTags(safe, ['Gluten-Free', 'Vegetarian']), false);
    const plan = generatePlan([soup, safe, bowl], {tags: ['Gluten-Free', 'Sausage'], count: 4});
    assert.deepEqual(plan.chosen, [safe]);
    assert.match(plan.status, /Only 1 of 4/);
    assert.deepEqual(plan.totals.calories, {total: 515, known: 1});
  });
  it('reports no match, missing targeted nutrition, and partial meals without a fallback', () => {
    assert.match(generatePlan([soup], {tags: ['Vegan']}).status, /No recipes/);
    assert.match(generatePlan([{tags: ['Sausage'], protein: 12}], {target: 500}).status, /don’t have per-serving calories/);
    assert.match(generatePlan([soup], {count: 3}).status, /Only 1 of 3/);
    assert.deepEqual(generatePlan([], {count: 3}).totals.calories, {total: null, known: 0});
  });
  it('keeps high-protein candidates outside a calorie shortlist', () => {
    const fillers = Array.from({length: 45}, (_, i) => ({title: 'Meal ' + i, calories: 600, protein: 30}));
    const best = {title: 'High-protein meal', calories: 850, protein: 64};
    assert.deepEqual(generatePlan([...fillers, best], {strategy: 'high-protein'}).chosen, [best]);
  });
  it('finds the calorie target and balanced strategy combinations', () => {
    const a = {calories: 490, protein: 20, carbs: 45, fat: 20};
    const b = {calories: 510, protein: 40, carbs: 55, fat: 20};
    const c = {calories: 500, protein: 0, carbs: 0, fat: 0};
    const d = {calories: 501, protein: 100, carbs: 100, fat: 100};
    assert.deepEqual(generatePlan([c, d, a, b], {count: 2, target: 1000}).chosen, [a, b]);
    assert.deepEqual(generatePlan([c, d, a, b], {count: 2, strategy: 'balanced', target: 1000}).chosen, [a, b]);
  });
  it('validates positive whole targets and distinguishes blank from malformed', () => {
    assert.deepEqual(parseTarget('  '), {value: null});
    assert.deepEqual(parseTarget('2000'), {value: 2000});
    for (const value of ['-10', '0', '3.5', '2e3', 'not a number']) assert.ok(parseTarget(value).error);
    assert.ok(parseTarget('', true).error);
  });
});
