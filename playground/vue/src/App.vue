<script setup lang="ts">
import hero from './hero.jpg'
</script>

<template>
  <h1>Vue</h1>
  <img id="plain" :src="hero" alt="Mountains at sunset" />
  <img id="srcset" src="./hero.jpg" srcset="./hero-800.jpg 800w, ./hero.jpg 2400w" sizes="50vw" alt="" />
  <img v-for="n in 2" :key="n" src="./hero-800.jpg" width="200" loading="lazy" alt="" />
  <div class="background"></div>
</template>

<style scoped lang="scss">
.background {
  height: 200px;
  background: url('./hero.jpg') center / cover;
}
</style>
