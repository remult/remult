<script lang="ts">
  import {
    Popover,
    PopoverContent,
    PopoverTitle,
    PopoverTrigger,
  } from '@ui-sdk/svelte/popover'
  import type { FieldUIInfo } from '../../../../core/server/remult-admin'
  import type { TableInfo } from '../core/god.svelte.js'
  import { settings } from '../core/settings.svelte.js'
  import Icon from '../shell/Icon.svelte'
  import { isHiddenByDefault, isRelationKey } from './columns.js'

  let {
    table,
    label,
  }: { table: TableInfo; label: (f: FieldUIInfo) => string } = $props()

  const override = $derived(settings.columns[table.superKey] ?? {})
  const hiddenByDefault = (f: FieldUIInfo) =>
    isHiddenByDefault(f, table.fields, table.ids, settings)
  const shown = (f: FieldUIInfo) => override[f.key] ?? !hiddenByDefault(f)
  const hiddenCount = $derived(table.fields.filter((f) => !shown(f)).length)

  function set(f: FieldUIInfo, on: boolean) {
    const next = { ...override }
    // back to the default: keep only real choices, so the global rules still apply
    if (on === !hiddenByDefault(f)) delete next[f.key]
    else next[f.key] = on
    if (Object.keys(next).length) settings.columns[table.superKey] = next
    else delete settings.columns[table.superKey]
  }

  function showAll() {
    settings.columns[table.superKey] = Object.fromEntries(
      table.fields.filter(hiddenByDefault).map((f) => [f.key, true]),
    )
  }

  function reset() {
    delete settings.columns[table.superKey]
  }
</script>

<Popover>
  <PopoverTrigger class="btn" data-variant="ghost" title="Show or hide columns">
    <Icon name="columns" size={14} /> Columns
    {#if hiddenCount}<span class="hidden-count"
        >{hiddenCount}<span class="sr-only"> hidden</span></span
      >{/if}
  </PopoverTrigger>
  <PopoverContent
    class="filter-pop columns-pop"
    align="end"
    sideOffset={6}
    collisionPadding={12}
  >
    <PopoverTitle class="sr-only">Columns</PopoverTitle>
    <div class="list" role="group" aria-label="Columns">
      {#each table.fields as f (f.key)}
        <label class="option">
          <input
            type="checkbox"
            checked={shown(f)}
            onchange={(e) => set(f, e.currentTarget.checked)}
          />
          <span class="check" aria-hidden="true"
            ><Icon name="check" size={11} stroke={2.5} /></span
          >
          <span class="name">{label(f)}</span>
          {#if table.ids[f.key]}<span class="tag" aria-hidden="true">id</span
            >{:else if isRelationKey(f, table.fields)}<span
              class="tag"
              aria-hidden="true">key</span
            >{/if}
        </label>
      {/each}
    </div>
    <div class="foot">
      <button class="link" type="button" onclick={showAll}>Show all</button>
      {#if settings.columns[table.superKey]}
        <button class="link" type="button" onclick={reset}>Reset</button>
      {/if}
    </div>
  </PopoverContent>
</Popover>

<style>
  .hidden-count {
    min-width: 16px;
    padding: 0 4px;
    border-radius: 8px;
    background: var(--bg-inset);
    color: var(--text-muted);
    font-size: var(--text-xs);
    font-variant-numeric: tabular-nums;
    text-align: center;
  }
  :global(.columns-pop) {
    width: 260px;
    padding: 4px;
  }
  .list {
    max-height: 320px;
    overflow-y: auto;
  }
  .option {
    position: relative;
    display: flex;
    align-items: center;
    gap: 8px;
    height: 28px;
    padding: 0 8px;
    border-radius: var(--radius-sm);
    cursor: pointer;
  }
  .option:hover,
  .option:has(input:focus-visible) {
    background: var(--bg-hover);
  }
  .option input {
    position: absolute;
    inset: 0;
    width: 100%;
    height: 100%;
    margin: 0;
    opacity: 0;
    cursor: pointer;
  }
  .check {
    display: grid;
    flex: none;
    place-items: center;
    width: 14px;
    height: 14px;
    border-radius: 3px;
    box-shadow: inset 0 0 0 1px var(--border-strong);
    color: transparent;
  }
  .option input:checked + .check {
    background: var(--accent);
    box-shadow: none;
    color: var(--accent-text);
  }
  .option input:focus-visible + .check {
    outline: 2px solid var(--ring);
    outline-offset: 1px;
  }
  .name {
    min-width: 0;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .tag {
    margin-inline-start: auto;
    color: var(--text-faint);
    font-size: var(--text-xs);
  }
  .foot {
    display: flex;
    gap: 12px;
    padding: 6px 8px 4px;
    border-top: 1px solid var(--border);
  }
  .link {
    padding: 0;
    border: 0;
    background: none;
    color: var(--accent);
    font-size: var(--text-xs);
    cursor: pointer;
  }
  .link:hover {
    text-decoration: underline;
    text-underline-offset: 2px;
  }
</style>
