import { existsSync, readFileSync } from 'node:fs'
import { z } from 'zod'

const code = z.string().regex(/^[A-Z0-9]{1,6}$/)
const table = z.record(z.string().min(1), z.array(code))
export const indexPath = 'src/runtime/station-index.json'

const coordinate = z.tuple([z.number(),z.number()])
function readIndex() {
  if (!existsSync(indexPath)) return { routes: {}, coordinates: {} }
  return z.object({ routes: table, coordinates: z.record(code,coordinate) })
    .parse(JSON.parse(readFileSync(indexPath, 'utf8')) as unknown)
}

export function network({ routes, coordinates }: {
  routes: Record<string,string[]>, coordinates: Record<string,[number,number]>
} = readIndex()) {
  const serving = new Map<string,Set<string>>()
  const trains = new Map<string,string[]>()
  function learn(id: string, stops: string[]) {
    for (const s of trains.get(id) ?? []) serving.get(s)?.delete(id)
    trains.set(id, stops)
    for (const s of stops) {
      const ids = serving.get(s) ?? new Set<string>()
      ids.add(id)
      serving.set(s, ids)
    }
  }
  for (const [id, stops] of Object.entries(routes)) learn(id, stops)
  const score = (s: string) => serving.get(s)?.size ?? 0
  const compare = (a: string,b: string) => score(b)-score(a) || a.localeCompare(b)
  function neighbors(s: string, reverse = false) {
    const found = new Set<string>()
    for (const id of serving.get(s) ?? []) {
      const line = trains.get(id)!
      const others = reverse ? line.slice(0,line.lastIndexOf(s)) : line.slice(line.indexOf(s)+1)
      for (const t of others) if (t !== s) found.add(t)
    }
    return found
  }

  function paths(from: string, to: string, changes: number, corridors: string[][], hints: string[]) {
    if (!changes) return []
    const forward = neighbors(from)
    const backward = neighbors(to,true)
    const useful = (s: string) => s !== from && s !== to
    // Approximate distances are a detour penalty only. Never infer a service from geography.
    function distance(a: string,b: string) {
      const p = coordinates[a]
      const q = coordinates[b]
      if (!p || !q) return NaN
      return Math.hypot((p[0]-q[0])*102,p[1]*111-q[1]*111)
    }
    const length = distance(from,to)
    function efficiency(path: string[]) {
      if (!length) return 1
      const line = [from,...path,to]
      const km = line.slice(1).reduce((sum,s,i) => sum + distance(line[i]!,s),0)
      return Number.isFinite(km) ? Math.min(1, (length+20)/(km+20)) ** 3 : 0.25
    }
    const weights = new Map<string,number>()
    const priority = (s: string) => {
      if (!weights.has(s)) weights.set(s,(1+score(s))*efficiency([s]))
      return weights.get(s)!
    }
    const suitable = (a: string,b: string) => priority(b)-priority(a) || compare(a,b)
    const corridor = new Set(corridors.flat().filter(useful))
    const common = [...forward].filter(s => backward.has(s) && useful(s))
    const singles = [...new Set([...corridor].sort(compare).concat(common.sort(suitable), hints.filter(useful)))]
    const groups: string[][][] = [singles.map(s => [s])]
    // Bound the beam before expanding. Never enumerate the national cross-product.
    const starts = [...forward].filter(useful).sort(suitable).slice(0,24)
    const ends = [...backward].filter(useful).sort(suitable).slice(0,24)
    if (changes > 1) {
      const pairs: string[][] = []
      const triples: string[][] = []
      const incoming = new Map((changes === 3 ? ends : []).map(s => [s, neighbors(s,true)]))
      for (const a of starts) {
        const next = neighbors(a)
        const middle = changes === 3 ? [...next].filter(useful).sort(suitable) : []
        for (const b of ends) {
          if (a === b) continue
          if (next.has(b)) pairs.push([a,b])
          let count = 0
          for (const m of middle) {
            if (m === a || m === b || !incoming.get(b)!.has(m)) continue
            triples.push([a,m,b])
            if (++count === 2) break
          }
        }
      }
      const weight = (p: string[]) => efficiency(p)*p.reduce((n,s) => n + score(s),0)
      for (const group of [pairs,triples]) if (group.length)
        groups.push(group.sort((a,b) => weight(b)-weight(a) || a.join().localeCompare(b.join())))
    }
    // A cold or incomplete graph may know only one side. Probe its best stations last.
    const fallback = [...new Set([...starts,...ends])].filter(s => !singles.includes(s)).sort(suitable)
    const ranked: string[][] = []
    for (let i = 0; ranked.length < 60 && groups.some(g => g[i]); i++)
      for (const group of groups) if (group[i]) ranked.push(group[i]!)
    return [...ranked,...fallback.map(s => [s])].slice(0,60)
  }
  return { learn, paths, score, stations: () => [...serving.keys()].sort(compare) }
}
