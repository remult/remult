<script lang="ts">
  import AccessMark from './AccessMark.svelte'
</script>

<ul class="legend" aria-label="Legend">
  <li><AccessMark state="yes" /> Allowed</li>
  <li><AccessMark state="no" /> Nobody</li>
  <li><AccessMark state="yes" rule="role" /> By a role</li>
  <li><AccessMark state="yes" rule="roles" /> By a list of roles</li>
  <li><AccessMark state="no" rule="role" /> Not your role</li>
  <li><AccessMark state="yes" rule="function" /> By a function</li>
  <li><AccessMark state="row" /> A function decides on save</li>
  <li>
    <AccessMark state="yes" prefilter /> Prefilter: the
    server narrows the rows you get
  </li>
</ul>

<style>
  .legend {
    display: flex;
    flex-wrap: wrap;
    gap: 6px 18px;
    margin: 0;
    padding: 0;
    list-style: none;
    color: var(--text-muted);
    font-size: var(--text-xs);
  }
  li {
    display: inline-flex;
    align-items: center;
    gap: 6px;
  }
</style>
