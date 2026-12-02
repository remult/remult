<script lang="ts">
  import {
    Popover,
    PopoverContent,
    PopoverTitle,
    PopoverTrigger,
  } from '@ui-sdk/svelte/popover'
  import type { FieldUIInfo } from '../../../../core/server/remult-admin'
  import { upsertChip } from '../query/filter-labels.js'
  import type { FilterChip } from '../query/filter-model.js'
  import Icon, { type IconName } from '../shell/Icon.svelte'
  import FilterEditor from './FilterEditor.svelte'

  let {
    field,
    filters,
    label,
    icon,
    typeName,
    captionOf,
    loadCounts,
    onchange,
  }: {
    field: FieldUIInfo
    filters: FilterChip[]
    label: string
    icon: IconName
    typeName: string
    captionOf: (id: unknown) => unknown
    loadCounts?: () => Promise<Map<unknown, number>>
    onchange: (filters: FilterChip[]) => void
  } = $props()

  let open = $state(false)
  /** The column's first chip: the header edits it instead of adding another. */
  const chip = $derived(filters.find((c) => c.field === field.key))
</script>

<Popover bind:open>
  <PopoverTrigger
    class="type"
    data-active={chip ? '' : undefined}
    aria-label={`Filter on ${label}${chip ? ' (filtered)' : ''}`}
    title={`Filter on ${label} (${typeName})`}
  >
    <Icon name={icon} size={12} />
  </PopoverTrigger>
  <PopoverContent
    class="filter-pop"
    align="start"
    sideOffset={6}
    collisionPadding={12}
    initialFocus="[data-autofocus]"
  >
    <PopoverTitle class="sr-only">Filter on {label}</PopoverTitle>
    {#if open}
      <FilterEditor
        {field}
        {chip}
        {label}
        {captionOf}
        {loadCounts}
        onapply={(c) => {
          open = false
          onchange(upsertChip(filters, c, chip))
        }}
        onremove={chip &&
          (() => {
            open = false
            onchange(filters.filter((x) => x !== chip))
          })}
      />
    {/if}
  </PopoverContent>
</Popover>
