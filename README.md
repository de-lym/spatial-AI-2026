# Last 10m — So close, yet so far · v3: the density city

A spatial-AI simulation of the **last ten metres of drone delivery**, asked as an urban question:
*as a city gets denser, where can a drone still land?* More people means taller buildings; taller buildings mean fewer yards,
crowded streets and a few rooftops — and the last ten metres change with them.

*Your package is only ten metres away. That doesn't mean you're getting it.*

(v2.4, the operator version, is frozen on the branch `last-10m-v2.4`.)

## Run

```sh
python3 -m http.server 8000
```

Open <http://localhost:8000> (ES modules need HTTP). No build step; three.js is vendored.

## You play two roles

| Role | Where | What you set |
|---|---|---|
| **City planner** | small plan card, left of the map | Up to four red **density centres** on the 7 × 7 lot plan: **− / +** to remove or add, drag a centre to move it, drag its ring to change its reach, **− / +** for its peak density (FAR). Parks, the pond, the school and the care centre are fixed. Templates: single core, two cores, main street, scattered. |
| **Fleet operator** | right column | Number of drones (**− / +**, 3–14) and agent memory (fresh / retained). |

The same plan is played in **three stages of one city**: the lots never change, only the density does
(centres at 15 % / 50 % / 100 % strength): 1 · Low (houses) → 2 · Mixed (3–6 floors) → 3 · Tall (towers).

## Rules generate everything else (`last10m/plan.js`)

- **Shops** (pick-up points) sit on the built lots nearest each density centre.
- **Drop points**, three kinds: **yard spot** (houses only, clear front), **rooftop** (towers whose neighbours are not more than 10 m taller),
  **ground locker** (placed greedily so every home is within a **200 m** walk; 160 households per locker).
- **Hubs**: the central plaza, plus up to two rooftop hubs where demand is far from it; drones are shared out by demand.
- **Orders** come from households (0.05 per household per 10 minutes). Residents **walk to lockers** to collect; rooftop parcels take the lift.

## Nobody at the console

Every event is handled by a rule: pedestrians and dogs under the drone (wait, then move to the backup spot), a car parked on the yard spot
(straight to the backup), pigeon flocks (climb and wait), two-drone conflicts (separation rule), no-fly zones (sensitive lots and the parade),
and confetti that follows the parade balloon (blinds the sensor → abort). There are no urgent orders, no customer replies and no gusts.

## Two views

| View | What it shows |
|---|---|
| **Map** | The 3D city, with the small plan on the left and the run on the right: a big **play / pause** button runs the three stages (each a 10-minute shift) at 4× / 8× / 16×, or **Skip to results**. Changing the plan or the fleet stops an unfinished run. A log of what the drones did. |
| **Memory** | Left: your plan for a finished stage, with drop points, where the drones flew and every event as an icon × count. Right: click an event, a drop point or a drone to **replay** it zoomed in (the world is deterministic, so a replay re-simulates the exact moment). |

## Report

The three stages side by side: the city (plan, drop points, incidents), homes and orders, % in residents' hands, order → hands time,
drop points opened / closed, how far residents walk (and lift floors), fairness by home type, fleet busy-ness with a Gantt chart per drone,
and the events. A second run is compared with the previous plan (▲ / ▼).

## Tests

`npm test` — engine tests for determinism, termination, tier bumping, tier ① auto-safety, conflict priority, event rates
vs. board values and city preset, retained-memory speed-up and the scorecard (`tests/last10m-world.test.js`), plus the v1
state-machine tests (`tests/last10m-sim.test.js`) and the earlier AIRSPACE / parade tests.

See [`docs/SEMANTIC_MODEL.md`](docs/SEMANTIC_MODEL.md) for the semantic model (environment, locations, distances, agents,
memory, event hierarchy, parameters). The original AIRSPACE README is in `docs/README-airspace.md`.
