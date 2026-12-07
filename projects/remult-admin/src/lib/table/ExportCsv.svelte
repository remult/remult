<script lang="ts">
  import {
    Popover,
    PopoverContent,
    PopoverTitle,
    PopoverTrigger,
  } from '@ui-sdk/svelte/popover'
  import type { EntityFilter, EntityOrderBy } from '../../../../core/index.js'
  import type { FieldUIInfo } from '../../../../core/server/remult-admin'
  import { god, type TableInfo } from '../core/god.svelte.js'
  import { settings } from '../core/settings.svelte.js'
  import Icon from '../shell/Icon.svelte'
  import { toast } from '../shell/Toasts.svelte'
  import { csvColumns, csvValue, toCsv, type CsvValueList } from './csv.js'
  import { valueKey } from './format.js'
  import { errorMessage } from './table-data.svelte.js'

  let {
    table,
    fields,
    where,
    orderBy,
    label,
  }: {
    table: TableInfo
    /** The visible columns, in order. */
    fields: FieldUIInfo[]
    where: EntityFilter<any>
    orderBy: EntityOrderBy<any>
    label: (f: FieldUIInfo) => string
  } = $props()

  const PAGE = 500

  let open = $state(false)
  let done: number | undefined = $state()
  const hasList = $derived(
    fields.some((f) => f.values.length && !f.relationToOne),
  )
  const modes: { value: CsvValueList; label: string }[] = [
    { value: 'label', label: 'Label' },
    { value: 'id', label: 'Id' },
    { value: 'both', label: 'Both' },
  ]

  async function run() {
    done = 0
    try {
      const cols = csvColumns(fields, settings.csvValueList, label)
      const lines = [cols.map((c) => c.header)]
      const relations = fields.filter((f) => f.relationToOne)
      // page by page: one huge find would hold the server and the tab hostage
      for (let page = 1; ; page++) {
        const items = await table.repo.find({
          where,
          orderBy,
          limit: PAGE,
          page,
        })
        const captions: Record<string, Map<unknown, unknown>> = Object.assign(
          {},
          ...(await Promise.all(
            relations.map((f) => god.displayValueForEach(f, items)),
          )),
        )
        for (const item of items)
          lines.push(
            cols.map((c) => {
              const v = item[valueKey(c.field)]
              return csvValue(
                c.field,
                v,
                captions[c.field.valFieldKey]?.get(v),
                c.part,
              )
            }),
          )
        done += items.length
        if (items.length < PAGE) break
      }
      download(toCsv(lines), `${table.key}.csv`)
      open = false
      toast.success(`${done} ${done === 1 ? 'row' : 'rows'} exported`)
    } catch (err) {
      toast.error(`Export failed: ${errorMessage(err)}`)
    } finally {
      done = undefined
    }
  }

  function download(text: string, name: string) {
    // BOM: Excel reads the file as UTF-8 instead of the system code page
    const url = URL.createObjectURL(
      new Blob(['﻿', text], { type: 'text/csv;charset=utf-8' }),
    )
    const a = document.createElement('a')
    a.href = url
    a.download = name
    a.click()
    setTimeout(() => URL.revokeObjectURL(url))
  }
</script>

<Popover bind:open>
  <PopoverTrigger class="btn" data-variant="ghost" title="Export rows as CSV">
    <Icon name="download" size={14} /> CSV
  </PopoverTrigger>
  <PopoverContent
    class="filter-pop csv-pop"
    align="end"
    sideOffset={6}
    collisionPadding={12}
    initialFocus="[data-autofocus]"
  >
    <PopoverTitle class="title">Export CSV</PopoverTitle>
    <p class="hint">
      Every row matching the current filters, visible columns only.
    </p>
    {#if hasList}
      <div class="row">
        <span class="label" id="csv-list-label">Value lists as</span>
        <div
          class="segmented"
          role="radiogroup"
          aria-labelledby="csv-list-label"
        >
          {#each modes as m (m.value)}
            <label
              class="seg"
              data-checked={settings.csvValueList === m.value ? '' : undefined}
            >
              <input
                type="radio"
                name={`csv-list-${table.superKey}`}
                value={m.value}
                bind:group={settings.csvValueList}
              />
              {m.label}
            </label>
          {/each}
        </div>
      </div>
    {/if}
    <button
      class="btn go"
      data-variant="primary"
      type="button"
      data-autofocus
      disabled={done !== undefined}
      onclick={run}
    >
      {#if done === undefined}
        <Icon name="download" size={14} /> Download
      {:else}
        Exporting... {done} rows
      {/if}
    </button>
  </PopoverContent>
</Popover>

<style>
  :global(.csv-pop) {
    display: flex;
    flex-direction: column;
    gap: 10px;
    width: 280px;
  }
  :global(.csv-pop .title) {
    margin: 0;
    font-size: var(--text-sm);
    font-weight: 600;
  }
  .hint {
    margin: 0;
    color: var(--text-muted);
    font-size: var(--text-sm);
  }
  .row {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 8px;
  }
  .label {
    color: var(--text-muted);
    font-size: var(--text-sm);
  }
  .segmented {
    display: inline-flex;
    padding: 2px;
    border-radius: 7px;
    background: var(--bg-inset);
    box-shadow: inset 0 0 0 1px var(--border);
  }
  .seg {
    position: relative;
    display: inline-flex;
    align-items: center;
    height: 22px;
    padding: 0 9px;
    border-radius: 5px;
    color: var(--text-muted);
    font-size: var(--text-sm);
    font-weight: 500;
    cursor: pointer;
  }
  .seg:hover {
    color: var(--text);
  }
  .seg[data-checked] {
    background: var(--bg-raised);
    color: var(--text);
    box-shadow:
      0 0 0 1px var(--border),
      0 1px 2px oklch(0 0 0 / 0.08);
  }
  .seg input {
    position: absolute;
    inset: 0;
    margin: 0;
    opacity: 0;
    cursor: pointer;
  }
  .seg:has(input:focus-visible) {
    outline: 2px solid var(--ring);
    outline-offset: 1px;
  }
  .go {
    justify-content: center;
    font-variant-numeric: tabular-nums;
  }
</style>
