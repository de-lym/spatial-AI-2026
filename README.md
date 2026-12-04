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
| **City planner** | plan card, left of the map | A few red, numbered **density centres** decide the whole city: one row per centre with its own density (**− / +**, shown as the tallest building it grows, 2 to 28 floors) and **×** to remove it (press or drag along its density bar to set it directly), **+ Add a centre** (up to four); drag a centre to move it and its ring to change its reach. Three presets to start from: **Low** (houses only, about 60 homes), **Mixed** (mostly 4–8 floors, about 750), **High** (towers up to 28 floors, about 4,800); any edit makes it **Custom**. Parks, the pond, the school and the care centre are fixed. |
| **Fleet operator** | right column | Number of drones (**− / +**, or click a dot; 3–14), agent memory (fresh / retained), flight trails on / off. |

Each lot looks at the centres around it: the nearer and denser a centre, the denser the lot (the centres add up), and the result picks
the building: houses, 4–8 floors or towers. What the small plan shows is exactly the city that runs.

Drop points are not shown while you plan: they come from the built city, so they **pop in when the city runs**, nearest the hub first: a hand-inked black × (1930s cartoon style, white rim, black outline) standing over each yard spot, roof and locker, gently bobbing; the small plan marks them too (× yard, boxed × roof, black bar locker).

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
| **Map** | The 3D city between the plan (left) and the run (right): the cards are numbered ① plan · ② fleet · ③ run; a big **play / pause** button runs one 10-minute shift of the planned city at 1× / 4× / 8× / 16×, or **Skip to results**. The plan is locked while a run plays. A log of what the drones did. |
| **Memory** | Left: any finished run of the session on the plan (all runs are kept, each button shows its result; **Start from this run** loads its plan back into the plan card to change it and run again), with drop points, where the drones flew and every event as an icon × count. Right: click an event, a drop point or a drone to **replay** it zoomed in (play / pause, and click or drag the timeline to jump). Memory opens already playing the run's first two-drone conflict; clicking an event type below the plan highlights those events and greys out the rest (the world is deterministic, so a replay re-simulates the exact moment). |

## Report

The last three runs side by side (for example Low, then High, then your own layout): the city (plan, drop points, incidents), homes and orders,
% in residents' hands, order → hands time, drop points, how far residents walk
(and lift floors), fairness by home type, fleet busy-ness with a Gantt chart per drone, and the events; ▲ / ▼ against the run to the left.

## Tests

`npm test` — engine tests for determinism, termination, tier bumping, tier ① auto-safety, conflict priority, event rates
vs. board values and city preset, retained-memory speed-up and the scorecard (`tests/last10m-world.test.js`), plus the v1
state-machine tests (`tests/last10m-sim.test.js`) and the earlier AIRSPACE / parade tests.

See [`docs/SEMANTIC_MODEL.md`](docs/SEMANTIC_MODEL.md) for the semantic model (environment, locations, distances, agents,
memory, event hierarchy, parameters). The original AIRSPACE README is in `docs/README-airspace.md`.
