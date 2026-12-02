<script lang="ts">
  import type { AdminRule } from '../../../../core/server/remult-admin'
  import {
    accessHint,
    accessLabel,
    PREFILTER_HINT,
    type AccessState,
  } from '../core/access.js'
  import Icon from './Icon.svelte'

  let {
    state,
    rule = 'bool',
    prefilter = false,
  }: {
    state: AccessState
    rule?: AdminRule
    prefilter?: boolean
  } = $props()

  // the glyph is the kind of rule, the color is the verdict for this user
  const glyph = $derived(
    state === 'row' || rule === 'function'
      ? 'ƒ'
      : rule === 'role'
        ? 'R'
        : rule === 'roles'
          ? 'R[]'
          : undefined,
  )
  const by: Record<AdminRule, string> = {
    bool: '',
    role: ', by a role',
    roles: ', by roles',
    function: ', by a function',
  }
  const name = $derived(
    accessLabel(state) +
      (state === 'row' ? '' : by[rule]) +
      (prefilter ? ', prefiltered' : ''),
  )
  const title = $derived(
    accessHint(state, rule) + (prefilter ? `. ${PREFILTER_HINT}` : ''),
  )
</script>

<span class="wrap" role="img" aria-label={name} {title}>
  <span
    class="mark"
    data-state={state}
    data-rule={rule}
    data-wide={glyph === 'R[]' ? '' : undefined}
    data-pf={prefilter && !glyph ? '' : undefined}
  >
    {#if glyph === 'ƒ'}
      <span class="fn" aria-hidden="true">ƒ</span>
    {:else if glyph}
      <span class="r" aria-hidden="true">{glyph}</span>
    {:else if prefilter}
      <Icon name="filter" size={13} stroke={2.2} />
    {:else}
      <Icon name={state === 'yes' ? 'check' : 'minus'} size={13} stroke={2.4} />
    {/if}
  </span>
  {#if prefilter && glyph}
    <span class="pf"><Icon name="filter" size={12} stroke={2.2} /></span>
  {/if}
</span>

<style>
  .wrap {
    display: inline-flex;
    align-items: center;
    gap: 3px;
    vertical-align: middle;
    cursor: help;
  }
  .mark {
    display: inline-grid;
    place-items: center;
    min-width: 22px;
    height: 22px;
    border-radius: 11px;
    color: var(--text-faint);
  }
  .mark[data-wide] {
    padding: 0 5px;
  }
  .mark[data-state='yes'] {
    background: var(--success-soft);
    color: var(--success);
  }
  .mark[data-state='yes'][data-pf] {
    background: var(--accent-soft);
    color: var(--accent);
  }
  /* refused by a rule that lets others in: not your role, not your case */
  .mark[data-state='no']:not([data-rule='bool']) {
    background: var(--danger-soft);
    color: var(--danger);
  }
  /* dashed, no fill: not a verdict yet, it depends on the row */
  .mark[data-state='row'] {
    box-sizing: border-box;
    border: 1.5px dashed var(--warning);
    color: var(--warning);
  }
  .r {
    font: 700 11px/1 var(--mono);
    letter-spacing: -0.02em;
  }
  .mark[data-state='no'] :is(.r, .fn) {
    text-decoration: line-through;
  }
  .fn {
    font: italic 600 15px/1 Georgia, 'Times New Roman', serif;
    translate: -0.5px -0.5px;
  }
  .pf {
    display: inline-grid;
    color: var(--accent);
  }
</style>
