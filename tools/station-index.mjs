import { readFileSync, writeFileSync } from 'node:fs'
import { indexPath, network } from '../src/runtime/network.ts'

// DataMeet Indian Railways schedules, CC0. Only topology is retained.
const file = process.argv[2]
const url = 'https://raw.githubusercontent.com/datameet/railways/master/'
async function download(name) {
  const response = await fetch(url+name,{ signal: AbortSignal.timeout(120000) })
  if (!response.ok) throw Error('Schedule download failed ' + response.status)
  return response.json()
}
const rows = file ? JSON.parse(readFileSync(file,'utf8')) : await download('schedules.json')
const points = process.argv[3] ? JSON.parse(readFileSync(process.argv[3],'utf8')) : await download('stations.json')
const coordinates = {}
if (!Array.isArray(rows)) throw Error('Expected an array of DataMeet schedule rows')
const trains = new Map()
const codes = new Set()
for (const row of rows) {
  const id = String(row.train_number ?? '').trim()
  const station = String(row.station_code ?? '').trim().toUpperCase()
  const day = Number(row.day)
  const clock = [row.arrival,row.departure].find(t => /^\d{1,2}:\d\d/.test(t))
  if (!/^[A-Z0-9-]+$/.test(id) || !/^[A-Z0-9]{1,6}$/.test(station) || !Number.isInteger(day) || !clock) continue
  codes.add(station)
  // Equal booked times include fast pass-throughs. Prefer a conservative
  // topology of terminals and positive dwell times for interchange ranking.
  if (row.arrival === row.departure) continue
  const [hour,minute] = clock.split(':').map(Number)
  const line = trains.get(id) ?? []
  line.push({ station, time: day*1440 + hour*60 + minute })
  trains.set(id,line)
}
const routes = Object.fromEntries([...trains].filter(([,line]) => line.length > 1)
  .map(([id,line]) => [id,line.sort((a,b) => a.time-b.time).map(stop => stop.station)]))
const graph = network({ routes, coordinates })
for (const feature of points.features) {
  const code = feature.properties.code
  if (!/^[A-Z0-9]{1,6}$/.test(code)) continue
  codes.add(code)
  const [x,y] = feature.geometry?.coordinates ?? []
  if (Number.isFinite(x) && Number.isFinite(y) && x > 65 && x < 100 && y > 5 && y < 38)
    coordinates[code] = [x,y]
}
const stations = [...codes].sort((a,b) => graph.score(b)-graph.score(a) || a.localeCompare(b))
if (!graph.stations().length) throw Error('No usable routes')
writeFileSync(indexPath,JSON.stringify({ routes, coordinates })+'\n')
writeFileSync('src/runtime/station-scores.csv','station,distinct_trains\n'+
  stations.map(s => s+','+graph.score(s)).join('\n')+'\n')
console.log(stations.length,'station codes and',Object.keys(routes).length,'trains indexed')
