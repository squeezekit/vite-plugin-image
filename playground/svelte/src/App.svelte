<script lang="ts">
  import hero from './hero.jpg'
</script>

<h1>Svelte</h1>
<img id="plain" src={hero} alt="Mountains at sunset" />
<img id="srcset" src="./hero.jpg" srcset="./hero-800.jpg 800w, ./hero.jpg 2400w" sizes="50vw" alt="" />
{#each [1, 2] as n (n)}
  <img src="./hero-800.jpg" width="200" loading="lazy" alt="" />
{/each}
