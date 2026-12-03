# Last 10m — Semantic Model (v3.1: the density city)

The model behind the simulation: what exists, how it is generated, located and measured, what each agent knows and does,
how events are handled, and how one city is compared with another. Code references point to `last10m/`.

**v3.1 in one paragraph.** The urban question is *density vs landing space*: as a city grows denser, where can a drone still put
a parcel down, and who pays for it? The user plays two roles beside one live map. As **city planner** they place a few
**density centres**; the centres alone decide every lot of the city. As **fleet operator** they choose the number of drones.
Fixed rules then generate shops, hubs and drop points. Each run is one 10-minute shift of that city, and **nobody sits at a
console**: every event is handled by a rule. The report puts the last three runs side by side.

## 1. Spatial idea

Physical proximity does not guarantee delivery, and density changes *how* it fails. A low city has a yard at every door, so
parcels land beside the customer, but dogs and parked cars get in the way. A dense city has no yards: parcels go to a few
rooftops and to ground lockers, residents walk or take the lift, and the drones crowd the same streets and roofs.

## 2. Environment

| Property | Choice | Where |
|---|---|---|
| Physical vs abstract | **Physical**: a 7 × 7 grid of lots in metres (1 scene unit = 5 m, 16 u lot pitch, roads between the lots) | `plan.js` `LOTS`, `ROADS`, `SCALE_M` |
| City | **Generated from the plan**: the density centres decide each lot's building; the hub, school, care centre, parks, pond and the parade route never change | `plan.js` `buildLots`, `FIXED` |
| Observability | **Partial**: a drone senses only within a range that grows with height and shrinks in confetti | `world.js` `sensorRadius` |
| Agents | **Multi-agent**: drones, pedestrians, residents collecting from lockers, dogs, pigeon flocks, a parade balloon | `world.js` |
| Dynamics | **Dynamic**: people walk, dogs run out, flocks cross, confetti and no-fly zones appear and vanish, the balloon moves | `world.js` `step` |
| Determinism | **Deterministic**: one plan + seed = one run. Separate seeded streams for orders, people, dogs, flocks and confetti. This is what makes the replay in Memory exact | `world.js` `seedOf` |

### From the plan to the city (`plan.js`)

1. **Density centres** (1 to 4). Each has a position, a **reach** (the ring) and a **density** (shown as the tallest building it
   grows: 2 to 28 floors).
2. **Each lot looks at the centres around it.** Its FAR is a base of 0.4 plus each centre's density times a smooth falloff
   over its reach; nearby centres add up.
3. **FAR picks the building:**

| FAR | Building | Floors | Households |
|---|---|---|---|
| < 1.2 | house (sometimes two small ones) | 2 | 1–2 |
| 1.2 – 3.2 | mid-rise (block or stepped) | 4–8 | 4 per floor |
| ≥ 3.2 | tower | 12–28 | 6 per floor |

4. **Presets** are starting layouts of centres: **Low** (about 60 homes, houses only), **Mixed** (about 750, mostly mid-rises),
   **High** (about 4,800, towers). Any edit makes the plan **Custom**.

What the small plan shows is exactly the city that runs; the 3D city is rebuilt from the same lots.

### Rules that generate the infrastructure (`plan.js` `generateInfra`)

| Thing | Rule |
|---|---|
| **Shops** (pick-up) | the built lots nearest each density centre, then more until there is about one per 150 households (at most 10), each extra one where the most homes are farthest from a shop; a shop lot has fewer homes. Orders go to a shop near the home |
| **Yard spot** (private) | every house with a clear front; serves that house only |
| **Rooftop** | every tower whose roof is reachable: no neighbour within one lot more than 10 m taller; residents take the lift |
| **Ground locker** | placed greedily where it serves the most unserved households within a **200 m walk along the pavement**, ≤ 160 households each, with a penalty for the parade route and for standing under windows. Mid-rises always use lockers |
| **Hubs** | the central plaza (10 ground slots and 4 on its tower roof), plus up to two rooftop hubs while the average flight is long, never on a roof that is a drop point; drones are shared out by demand |

Drop points are **not shown while planning**: they belong to the built city, so they appear when the city runs.

### Occupants

| Class | Instances | Role |
|---|---|---|
| **Obstacle** (never crossed) | buildings, trees, lamp posts and signals, parked cars, pigeons, other drones, no-fly zones, the balloon | hard constraint |
| **Hindrance** (costs time) | pedestrians and dogs under the drop, confetti, hover time, queues at shops, hubs and lockers | slower, longer waits |
| **Affordance** (helps) | the drop point itself, a backup spot beside a yard, a nearby locker, known landmarks, retained memory | faster, fewer failures |

## 3. Location (three notions)

1. **Grid cell**: the drone writes what it senses into a knowledge grid of 5 m cells around the drop spot (unknown / free /
   static / dynamic + time seen). Shown in the replay with *Drone knowledge*.
2. **Address / drop point**: every household has a lot, a door (front of the lot) and an assigned drop point (yard, roof or
   locker). A yard spot also has a backup spot 16 m beside it.
3. **Landmark**: a place the drone has recognised; learned after a few seconds of sightings and kept in memory.

The continuous location `{x, y, z}` in metres carries all three.

## 4. Distance (three notions, each with its own metric)

| Distance | Metric | Use |
|---|---|---|
| **Flight** | metres flown along the planned route, hub → shop → drop point → hub | flight time, fleet load |
| **Walk** | metres a resident walks from their door to a locker, along the pavement lane 1.7 u off the road centre lines, then straight in | the 200 m rule, *Residents walk* in the report. The rule and the measured walk use the same route (`sidewalkPath`) |
| **Lift** | floors a rooftop parcel is carried down | *lift N floors* in the report |

Every leg is planned by the AIRSPACE route planner (building volumes with clearance, restricted volumes, landing columns). A
drone never cuts through a building; when it is sent to a far spot (a locker down the street) it climbs and flies a planned
leg rather than sliding along at hover height. Without the planner (node tests) the fallback is straight up, over, down.

## 5. Agents

| Agent | Goal | Knowledge / sensing | Behaviour | Measured by |
|---|---|---|---|---|
| **Delivery drone** (3–14) | collect at the shop, put the parcel down at the drop point, fly home | starts with no knowledge of any address; sensor disc that shrinks in confetti; own knowledge grid | follows rules (below); keeps separation; queues at shops, hubs and spots | busy %, flight minutes, events met |
| **Resident** | get the parcel into their hands | notified when it lands | yard: takes it in (30–90 s); roof: lift down (20 s + 3 s per floor); locker: sets off after 10–40 s and walks there and back | order → hands time, walk metres |
| **Pedestrian** | walk to an address | its own path | pavement lanes, then straight in to a door | times it entered a descent zone |
| **Dog** | stay in its yard; run to a parcel coming down | none modelled | only where there are houses | times it blocked a drop |
| **Pigeon flock** | cross the city on a straight line | none modelled | flies above the tallest roof on its line | times it entered a drone's path |
| **Parade balloon** | follow the parade route | — | a moving obstacle with confetti trailing behind it | no-fly zone, sensor occlusion |

The number of pedestrians, dogs and flocks follows the city: more households bring more people, houses bring dogs, parks bring pigeons.

### Spatial memory

* **Fresh** forgets everything at the start of a run; **Retained** keeps learned landmarks between runs (browser storage).
  A known address is located and scanned faster.
* **Static knowledge can be reused, dynamic conditions must be revalidated**: memory never proves a spot is clear.

## 6. Orders and a run

* Orders come from households: **0.05 orders per household per 10 minutes**, weighted by household count. There are no
  urgent orders and no delivery radius. Each order is collected at a shop, usually a nearby one.
* An idle drone takes the nearest of the five oldest waiting orders. Departures and landings are spaced per hub.
* Flight: **hub → shop (pick-up) → drop point → Locate → Descend → Scan → Verify → Lower → Release → Reel up → Leave → hub**.
  Verify reads five checks from what the drone senses: right place · space safe · descent path clear · spot available · authorized.
* A run is **one 10-minute shift**. Watched at 4× / 8× / 16×, or computed at once (*Skip to results*).

## 7. Events, all handled by rules

| Event | Tier | Comes from | Rule |
|---|---|---|---|
| Pedestrian in descent zone | ① | people near doors and lockers | stop and hover; if they stay 30 s, go to another spot |
| Two-drone conflict | ① | path or column overlap (dense cities) | the priority rule: the other drone yields |
| No-fly zone | ① | sensitive lots, the parade | route around the zone and keep flying (recorded as resolved by "detour"); wait outside only if the drone's own destination lies inside the zone |
| Dog on drop spot | ② | houses | wait; if it stays 30 s, go to the backup spot |
| Pigeon flock in path | ② | flocks | hold 10 s, then climb over |
| Confetti blinds the sensor | ② | trailing behind the balloon | climb, wait; after 45 s abort |
| Car on the drop spot | ③ | yard spots | go to the backup spot at once |

"Another spot" is the yard's backup spot, or the nearest locker the resident can still walk to (≤ 200 m); with none, the drone flies home. A far spot is reached by a planned flight, not by sliding over at hover height.
A last-resort **separation guard** keeps drones at least 8 m apart horizontally or 6.4 m vertically, independent of events; when it nudges a drone aside (or up or down) it checks every other drone, so it never pushes one into another.

## 8. Design and comparison

* **Planner**: the density centres (or a preset). **Operator**: drones 3–14, agent memory, flight trails. Seed is fixed per plan.
* **Report**: the last three runs side by side: the city with its drop points and incidents, homes and orders, % in
  residents' hands, order → hands minutes, drop points by type, how far residents walk and how many floors they ride,
  fairness by home type (houses / mid-rises / towers), fleet busy % with a Gantt chart per drone, events by type; ▲ / ▼
  against the run to the left. A run of the same plan as an earlier one is labelled *same plan as run N* (with *memory from
  run N* when memory is retained), so the difference between them reads as what the drones learned.
* **Memory**: any of those runs on the plan, with flight tracks and events as icons × count; clicking one replays that
  moment (re-simulated, since the world is deterministic), with play / pause and a timeline to drag.

## 9. Parameters grounded in public figures

| Parameter | Value | Reference |
|---|---|---|
| Cruise height | 50 m, more over tall buildings | Wing: typically ~150 ft |
| Cruise speed | 20 m/s | Wing ~60 mph, Zipline P2 ~70 mph (conservative urban value) |
| Delivery hover + tether | 7 m | Wing: ~7 m (23 ft) hover, package lowered on a tether |
| Hover budget | 75 s | Wing ~30 s, Zipline ~75 s over the home |
| Walk to a locker | ≤ 200 m | a common target for parcel-locker networks (a few minutes' walk) |
| Order rate, locker capacity, separation | simulation assumptions | no public standard found |

## 10. Known limits and open questions

* **High saturates any fleet.** About 240 orders per shift against at most 14 drones: most orders are still waiting at the end.
  This is the finding the model is built to show, but the report should say it plainly.
* **Low is quiet.** About 60 homes give 3–4 orders per shift; few events happen.
* **Mid-rises never get a rooftop**, even at 8 floors; their residents always walk to a locker.
* Pedestrians follow lanes and do not avoid each other; pigeons fly over every roof on their line rather than between buildings.
