# Last 10m — Semantic Model (v3.1: the density city)

The model behind the simulation: what exists, how it is generated, located and measured, what each agent knows and does,
how events are handled, and how one city is compared with another. Code references point to `last10m/`.

**v3.1 in one paragraph.** The urban question is *density vs landing space*: as a city grows denser, where can a drone still put
a parcel down, and who pays for it? The user plays two roles beside one live map. As **city planner** they place a few
**density centres**; the centres alone decide every lot of the city. As **fleet operator** they choose the number of drones.
Fixed rules then generate shops, hubs and drop points. Each run is one 10-minute shift of that city, and **nobody sits at a
console**: every event is handled by a rule. Memory keeps every run; the report puts the last three side by side.

## 0. How this model meets the brief

| Requirement (final submission brief) | How Last 10m meets it | Section |
|---|---|---|
| A baseline simulation from a semantic model of a spatial idea | *Density vs landing space*: one city, generated from the plan, run for a 10-minute shift | 1, 2, 6 |
| At least two notions of location, each occupant located in each frame of reference | World coordinates · lot grid · address and drop point · the drone's local knowledge grid · altitude and floors | 3 |
| At least two notions of distance, each with its own metric | Flight metres along the planned route · walking metres along the pavement · lift floors | 4 |
| At least two kinds of spatial agents | Delivery drones and residents (with pedestrians, dogs, pigeon flocks and the parade balloon) | 5 |
| Limited knowledge of the environment, but they scan | Sensor range 15–30 m that shrinks to 3 m in confetti; Locate → Scan → Verify fills a knowledge grid | 5 |
| Spatial memory: landmarks used later for better decisions | A drop spot watched from above for 3 s becomes a landmark; next time it is located and scanned in 1 s instead of 4 s / 2.5 s | 5 |
| At least one goal per agent, with a measurable performance for each goal | Goal and performance columns for every agent type | 5 |
| Agents plan ahead | Route planning through the 3D city, re-planning higher when blocked, choosing a reachable backup spot, queueing | 5 |
| Environment: physical vs abstract | Physical (metres, real building heights) | 2 |
| Partial observability | Only within the sensor range | 2, 5 |
| Multi-agent (agents consume space) | Drones keep separation and queue; people and dogs occupy drop zones | 2, 7 |
| Dynamic or static (our choice) | Dynamic | 2 |
| Deterministic or not (our choice) | Deterministic: one plan + seed = one run (this is what makes the replay exact) | 2 |
| Obstacles | Buildings, trees, poles, parked cars, other drones, no-fly zones, the balloon | 2 |
| Hindrances and affordances (regions with a penalty or a bonus) | Regions table: no-fly zones, confetti, the parade route, crowded pavements, busy pads (penalties); yards, rooftops, locker walking areas, hub areas, known landmarks (bonuses) | 2 |
| Primary function: the user generates multiple environment options and views their dynamics | Manual: plan → run → compare; Memory keeps every run, any run can seed the next plan (*Start from this run*) | 8 |
| Secondary function: real-world data | Parameters from published drone-delivery figures; a real-place preset is still open | 9, 10 |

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

### Occupants: obstacles

Obstacles are never crossed: buildings (with clearance), trees, lamp posts and signals, parked cars on a yard spot, pigeon
flocks, other drones (separation), no-fly zones, the parade balloon.

### Regions: hindrances and affordances

Regions of space that cost or help the performance measures in section 5.

| Region | Kind | Where | Effect on performance |
|---|---|---|---|
| **No-fly zone** | hindrance | the school and the care centre lots; a moving zone around the parade | longer flights (route around it); a drop inside it must wait |
| **Confetti cloud** | hindrance | trailing behind the parade balloon | sensor range falls to 3 m: climb and wait, abort after 45 s |
| **Parade route** | hindrance | the fixed parade streets | lockers placed along it are penalised; crowds and balloon pass through |
| **Descent zone with people or a dog** | hindrance | 13 m around a busy drop spot (pavements, doors, yards) | hover time, then a move to another spot |
| **Busy pad** | hindrance | above a shop, hub or drop spot already in use | queueing on stacked levels |
| **Dense block** | hindrance | where towers stand close | rooftops blocked by taller neighbours; residents walk to lockers |
| **Yard** | affordance | the front of every house | the parcel lands beside the door: no walk |
| **Rooftop** | affordance | reachable tower roofs | short flights, no street crowds; the resident takes the lift |
| **Locker walking area** | affordance | 200 m along the pavement around each locker | everyone inside has a drop point within a few minutes' walk |
| **Hub area** | affordance | around the central plaza and the rooftop hubs | short trips out and home |
| **Known landmark** | affordance | a drop spot the drone has learned | faster locate and scan |

## 3. Location: five frames of reference

Every occupant has a location in each frame that applies to it.

| Frame | What a location is | Who is located in it | Used for |
|---|---|---|---|
| **World** | `{x, y, z}` in metres (1 u = 5 m) from the central plaza | everything | physics, sensing, separation |
| **Lot grid** | a lot `A1`–`G7` on the 7 × 7 plan, and the road between lots | buildings, shops, hubs, drop points, homes | the plan, density, infrastructure rules |
| **Address** | a household's lot, its door and its assigned drop point (yard, roof or locker; a yard also has a backup spot 16 m beside it) | residents, orders, drop points | where a parcel goes and who walks to it |
| **Drone knowledge grid** | a cell of a 13 × 13 grid of 5 m cells centred on the drop spot: unknown / free / static / dynamic, with the time seen | what one drone has sensed | Scan and Verify (shown in the replay as *Drone knowledge*) |
| **Height** | metres above the ground, and floors of a building | drones, rooftop pads, residents in towers | cruise height, landing on roofs, lift time |

A **landmark** is a drop spot a drone has recognised (see *Spatial memory*); it is kept by address.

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

| Agent | Goal | Knowledge / sensing | Behaviour |
|---|---|---|---|
| **Delivery drone** (3–14) | collect at the shop, put the parcel down safely at the drop point, fly home | starts with no knowledge of any address; sensor range 15–30 m (growing with height), 3 m in confetti; own knowledge grid | follows the flight steps and the event rules; keeps separation; queues at shops, hubs and spots |
| **Resident** | get the parcel into their hands | notified when it lands | yard: takes it in (30–90 s); roof: lift down (20 s + 3 s per floor); locker: sets off after 10–40 s and walks there and back |
| **Pedestrian** | reach an address | its own route | pavement lanes, then straight in to a door |
| **Dog** | guard its yard; run to a parcel coming down | none modelled | only where there are houses |
| **Pigeon flock** | cross the city | none modelled | a straight line above the tallest roof on it |
| **Parade balloon** | follow the parade route | — | a moving obstacle with confetti trailing behind it |

### Goals and how each is measured

| Goal | Performance measure | Shown in |
|---|---|---|
| Drone: deliver | % of orders in residents' hands; orders still waiting at the end | report, status bar |
| Drone: deliver quickly | order → hands minutes; flight minutes | report |
| Drone: deliver safely | events met, two-drone conflicts, aborts, moves to another spot | report, Memory |
| Fleet: be used well | busy % per drone (Gantt chart of flying, at the shop, at the spot, holding, events) | report |
| Resident: get the parcel | order → hands minutes; walking metres; lift floors | report |
| Resident: fair service | % in hands and walking metres by home type (houses / mid-rises / towers) | report |
| Pedestrian, dog, pigeon flock, balloon | not optimised: they are the city's other occupants; counted as the events they cause for the drones | report, Memory |

### Planning ahead

* **Route planning**: every leg (hub → shop → drop point → hub) is planned through the 3D city by the AIRSPACE planner
  before take-off, with building clearance, restricted volumes and landing columns.
* **Re-planning**: a drone held by another for 4 s re-plans its leg 15 m higher; a no-fly zone on the way is routed around.
* **Choosing where to go next**: when a spot is blocked it picks the backup spot or the nearest locker the resident can
  still walk to (≤ 200 m), and flies a planned leg there.
* **Order choice**: an idle drone takes the nearest of the five oldest waiting orders.

The number of pedestrians, dogs and flocks follows the city: more households bring more people, houses bring dogs, parks bring pigeons.

### Spatial memory

* A drop spot becomes a **landmark** after the drone has watched it from right above for 3 s (Locate, Descend, Scan, Verify,
  Wait or Lower). It is kept by address.
* Next time, a known address is **located in 1 s instead of 4 s and scanned in 1 s instead of 2.5 s**, and Verify reads
  *known landmark (memory)*.
* **Fresh** forgets everything at the start of a run; **Retained** keeps landmarks between runs (browser storage). The report
  labels a repeat of the same plan *memory from run N*, so the gain from memory can be read off ▲ / ▼.
* **Static knowledge can be reused, dynamic conditions must be revalidated**: memory never proves a spot is clear.

## 6. Orders and a run

* Orders come from households: **0.05 orders per household per 10 minutes**, weighted by household count. There are no
  urgent orders and no delivery radius. Each order is collected at a shop, usually a nearby one.
* An idle drone takes the nearest of the five oldest waiting orders. Departures and landings are spaced per hub.
* Flight: **hub → shop (pick-up) → drop point → Locate → Descend → Scan → Verify → Lower → Release → Reel up → Leave → hub**.
  Verify reads five checks from what the drone senses: right place · space safe · descent path clear · spot available · authorized.
* A run is **one 10-minute shift**. Watched at 1× / 4× / 8× / 16×, or computed at once (*Skip to results*).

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

## 8. Generating environments (the primary function)

The user is the environment designer. The loop is manual:

1. **Plan** a city: pick a preset (Low, Mixed, High) or place and tune up to four density centres; set the fleet.
2. **Run** it: one 10-minute shift, watched or computed at once.
3. **Compare**: the report shows the last three runs side by side.
4. **Look back**: Memory keeps **every run of the session** (up to 24), each with its plan, drop points, flight tracks, events
   and a replay, and the result of each run on its button.
5. **Branch**: *Start from this run* loads any earlier run's plan and fleet back into the plan card, to change it and run
   again. So the designer can pick the best of several cities and grow new variations from it.

An automated loop (generate, score, modify, repeat for a number of epochs) is not built; see section 10.

* **Planner**: the density centres (or a preset). **Operator**: drones 3–14, agent memory, flight trails. Seed is fixed per plan.
* **Report**: the last three runs side by side: the city with its drop points and incidents, homes and orders, % in
  residents' hands, order → hands minutes, drop points by type, how far residents walk and how many floors they ride,
  fairness by home type (houses / mid-rises / towers), fleet busy % with a Gantt chart per drone, events by type; ▲ / ▼
  against the run to the left. A run of the same plan as an earlier one is labelled *same plan as run N* (with *memory from
  run N* when memory is retained), so the difference between them reads as what the drones learned.
* **Memory**: any run of the session on the plan, with flight tracks and events as icons × count; clicking one replays that
  moment (re-simulated, since the world is deterministic), with play / pause and a timeline to drag.

## 9. Real-world data: parameters grounded in public figures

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
* **No automated environment search.** Environments are generated by hand (section 8); there is no epoch loop.
* **No real place yet.** The city is generated, not measured; a preset built from a real New York block (building heights
  from NYC open data, orders by time of day) would cover the brief's "real place in three dimensions + time".
* Pedestrians follow lanes and do not avoid each other; pigeons fly over every roof on their line rather than between buildings.
