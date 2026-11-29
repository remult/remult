<script lang="ts">
  import {
    Dialog,
    DialogBackdrop,
    DialogClose,
    DialogContent,
    DialogDescription,
    DialogTitle,
  } from '@ui-sdk/svelte/dialog'
  import { userInfoJson, userRoles } from '../core/access.js'
  import { god } from '../core/god.svelte.js'
  import { highlightJson } from '../fields/json-text.js'
  import Avatar from './Avatar.svelte'
  import Icon from './Icon.svelte'
  import { shell } from './shell.svelte.js'

  const user = $derived(god.user)
  const roles = $derived(userRoles(user))
  const info = $derived(userInfoJson(user))

  function changeToken() {
    shell.accessOpen = false
    shell.settingsOpen = true
  }
</script>

<Dialog bind:open={shell.accessOpen}>
  <DialogBackdrop class="scrim" />
  <DialogContent class="access">
    <header class="head">
      <div>
        <DialogTitle class="title">Your access</DialogTitle>
        <DialogDescription class="desc"
          >Who the server sees for this token.</DialogDescription
        >
      </div>
      <DialogClose
        class="btn"
        data-variant="ghost"
        data-icon
        aria-label="Close your access"
      >
        <Icon name="x" />
      </DialogClose>
    </header>

    <div class="body">
      <section class="who" aria-label="User">
        <Avatar name={user?.name ?? (user ? user.id : undefined)} size={40} />
        <div class="id-block">
          {#if user}
            <span class="name" data-testid="access-name"
              >{user.name ?? user.id}</span
            >
            <span class="uid"><span class="k">id</span> {user.id}</span>
          {:else}
            <span class="name" data-testid="access-name">Anonymous</span>
            <span class="uid">No user for this token.</span>
          {/if}
        </div>
        <button class="btn" type="button" onclick={changeToken}>
          <Icon name="key" size={14} /> Change token
        </button>
      </section>

      {#if user}
        <section class="section" aria-labelledby="access-roles">
          <h3 id="access-roles">Roles</h3>
          {#if roles.length}
            <ul class="chips" aria-labelledby="access-roles">
              {#each roles as role (role)}
                <li class="chip">{role}</li>
              {/each}
            </ul>
          {:else}
            <p class="none">No roles</p>
          {/if}
        </section>

        {#if info}
          <section class="section" aria-labelledby="access-info">
            <h3 id="access-info">Other user info</h3>
            <pre class="json">{@html highlightJson(info)}</pre>
          </section>
        {/if}
      {/if}

      <p class="per-entity">
        Access per entity is on <a href="#/" onclick={() => (shell.accessOpen = false)}>Home</a>.
      </p>
    </div>
  </DialogContent>
</Dialog>

<style>
  :global(.access) {
    position: fixed;
    top: 50%;
    left: 50%;
    translate: -50% -50%;
    display: flex;
    flex-direction: column;
    width: min(600px, calc(100vw - 32px));
    max-height: calc(100dvh - 48px);
    margin: 0;
    padding: 0;
    border: 0;
    border-radius: 12px;
    background: var(--bg-raised);
    color: var(--text);
    box-shadow:
      0 0 0 1px var(--border),
      var(--shadow-pop);
    transition:
      opacity 150ms var(--ease-out),
      scale 150ms var(--ease-out);
  }
  :global(.access:is([data-starting-style], [data-ending-style])) {
    opacity: 0;
    scale: 0.98;
  }
  .head {
    display: flex;
    align-items: flex-start;
    justify-content: space-between;
    gap: 12px;
    padding: 16px 12px 12px 20px;
  }
  :global(.access .title) {
    margin: 0;
    font-size: var(--text-lg);
    font-weight: 600;
  }
  :global(.access .desc) {
    margin: 2px 0 0;
    color: var(--text-muted);
    font-size: var(--text-sm);
  }
  .body {
    overflow-y: auto;
    padding: 0 20px 4px;
  }
  .who {
    display: flex;
    align-items: center;
    gap: 12px;
    padding: 16px 0;
    border-top: 1px solid var(--border);
  }
  .id-block {
    flex: 1;
    min-width: 0;
    display: flex;
    flex-direction: column;
  }
  .name {
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
    font-size: var(--text-lg);
    font-weight: 600;
  }
  .uid {
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
    color: var(--text-muted);
    font-family: var(--mono);
    font-size: var(--text-sm);
  }
  .uid .k {
    color: var(--text-faint);
  }
  .section {
    display: flex;
    flex-direction: column;
    gap: 10px;
    padding: 14px 0 18px;
    border-top: 1px solid var(--border);
  }
  h3 {
    margin: 0;
    font-size: var(--text-sm);
    font-weight: 600;
    color: var(--text-muted);
  }
  .none {
    margin: 0;
    color: var(--text-faint);
    font-size: var(--text-sm);
  }
  .chips {
    display: flex;
    flex-wrap: wrap;
    gap: 6px;
    margin: 0;
    padding: 0;
    list-style: none;
  }
  .chip {
    padding: 0 8px;
    border-radius: 10px;
    background: var(--accent-soft);
    color: var(--accent);
    font-family: var(--mono);
    font-size: var(--text-sm);
    line-height: 20px;
  }
  .json {
    max-height: 280px;
    margin: 0;
    padding: 8px 12px;
    overflow: auto;
    border: 1px solid var(--border);
    border-radius: var(--radius);
    background: var(--bg);
    font-family: var(--mono);
    font-size: var(--text-sm);
    line-height: 1.55;
    white-space: pre-wrap;
    overflow-wrap: anywhere;
  }
  .json :global(.k) {
    color: var(--accent);
  }
  .json :global(.s) {
    color: var(--success);
  }
  .json :global(.n) {
    color: var(--warning);
  }
  .json :global(.b) {
    color: var(--danger);
  }
  .json :global(.p) {
    color: var(--text-muted);
  }
  .per-entity {
    margin: 0;
    padding: 12px 0 16px;
    border-top: 1px solid var(--border);
    color: var(--text-muted);
    font-size: var(--text-sm);
  }
  .per-entity a {
    color: var(--accent);
  }
  @media (max-width: 520px) {
    .who .btn {
      display: none;
    }
  }
</style>
