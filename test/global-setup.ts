import { rm } from 'node:fs/promises'
import { TMP } from './helpers.ts'

export default async function setup(): Promise<() => Promise<void>> {
  await rm(TMP, { recursive: true, force: true })
  return () => rm(TMP, { recursive: true, force: true })
}
