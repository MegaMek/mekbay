# V1 to V2 conversion audit

At `ae7fb310d`, both Core 2026 and Total Warfare loaded **1,830 forces and 6,801 of 6,804 unit entries**. The converter skipped three unresolved entries and reported partial state for 340 units in each run. No force failed and no unit required a full state reset.

**Conversion still loses some playable state.** The clearest cases are the Crockett's relocated ammunition, equipment modes that V2 can store, and stationary movement with an omitted distance. On four Atlas AS7-A entries, hits stayed in the same slots but damaged different equipment.

## The 17 ammunition choices

Of 136 Mek bins with a different munition selected in V1, 119 kept that selection. All three non-Mek selections survived. The 17 misses cover 10 distinct munition names on 11 Meks in 10 forces. Repeated messages within a unit collapse into one warning, which names the current bin. **All 17 recorded zero shots spent.** The [V1 loader](../src/app/models/runtime/legacy-equipment-v1.ts) used the installed munition, which sometimes changed the number of shots available.

Slots below start at 1. LT and RT mean left and right torso. Parentheses show shots per bin when V1 provided a capacity.

| Bins | Unit and saved slot | V1 selection | Result in both rulesets |
| ---: | --- | --- | --- |
| 2 | Crockett CRK-5003-3, RT9–10 | LB 10-X Cluster (10) | Those slots now hold SRM-6 ammo (15). The LB-X bins keep their standard loads. |
| 2 | Firefly FFL-3A, RT9 and RT10 | Clan LRM-5 Semi-Guided and Dead-Fire (24) | Standard Inner Sphere LRM-5 (24) |
| 1 | Archer ARC-7C, LT10 | Clan LRM-20 Anti-TSM with Incendiary (6) | Clan LRM-20 Artemis V-capable (6) |
| 3 | Vulture Mk IV Prime, RT5 and Vulture A, RT6 and LT6 | Clan SRM-6 Tandem-Charge (7) | Standard Clan SRM-6 (15) |
| 3 | Nova Cat B, RT8 and LT8–9 | Clan LRM-15 Semi-Guided (8) | Standard Clan LRM-15 (8) |
| 2 | Nova Cat B in another force, RT12 and LT12 | Clan LRM-15 Swarm-I (8) | Standard Clan LRM-15 (8) |
| 1 | Blackjack BJ-5, LT8 | Caseless LAC/2 (44) | Standard LAC/2 (45) |
| 2 | Centurion CN9-A, RT2 and Rifleman RFL-3C, RT3 | Caseless AC/10 | Standard AC/10 |
| 1 | Rifleman IIC 10, RT6 | Clan ProtoMech AC/8 Precision (5) | Standard ProtoMech AC/8 (10) |

### Why they fell back

- **2 relocated bins.** The Crockett's three LB-X bins moved from RT9–11 to RT6–8 in mm-data `686e11aa93`. The [Mek restorer](../src/app/models/runtime/state-restorer.ts) only looks elsewhere when it finds no bin at the saved slot. V2 accepted both Cluster loads in RT6–7 and also in RT7–8. The same Cluster choice survived on two Atlas II (Devlin) bins without intervention. The two saved rows alone leave the exact Crockett bin pair ambiguous. In a separate in-memory test, setting one spent shot on the old RT9 entry deducted it from SRM-6 in both rulesets. No such deduction occurred in the archives.
- **11 selections of six retired Clan variants.** Equipment catalog revision `633135b0a` removed these variants. Inner Sphere alternatives match the weapon family, rack size and munition flags. The Firefly already carries Inner Sphere launchers, and both alternatives survived reload at 24 shots with no tech-base warning. The other nine substitutions raised a tech-base warning and reduced capacity by one shot per bin compared with V1. An automatic substitution would change the loadout.
- **3 caseless loads.** The catalog still contains both caseless types. The [compatibility check](../src/app/utils/ammo-validity.util.ts) requires the original and candidate to agree on `M_CASELESS`. All three original bins are conventional. This check also existed in V1.
- **1 Precision load.** The catalog resolves the Rifleman IIC’s old Precision name to standard ProtoMech AC/8 ammo. There is no distinct Precision load for that family and rack size. Accepting the alias would still lose the effect.

Core 2026 preserved the shot counts on all 297 Mek bins with spent shots. This includes one Atlas AS7-A bin that moved. Total Warfare capped three Hunchback HBK-6N Precision AC/20 bins at two spent shots each instead of three. All three kept Precision. This capacity warning is separate from the 17 misses.

## Partial-state warnings

Counts are affected unit entries. One unit had both C3 and slot warnings, and three had both mode and movement warnings. Subtracting those four overlaps gives 340 units across 165 Core 2026 forces or 166 Total Warfare forces.

| Cause | Core 2026 | Total Warfare | What happened |
| --- | ---: | ---: | --- |
| C3 link flag | 202 | 202 | 175 Meks and 27 other units in 56 forces had `c3Linked: true`. None of these forces saved explicit connections. The flag alone cannot reconstruct the network. |
| Critical slot occupant | 77 | 77 | 124 critical slots had a different label or occupant. |
| Equipment modes | 24 | 23 | Includes defaults and recoverable selections. |
| Movement | 23 | 23 | 14 runs and 3 jumps lack piloting history. Five stationary declarations omit distance. One Amarok saved `sprint` at distance zero. |
| Unsupported munition | 11 | 11 | The 17 bins above. |
| Critical hit limit | 3 | 3 | Nightstar NSR-9J LT4, Centurion CN9-D3 RT3 and Hunchback HBK-4P RA2 had 2, 3 and 2 hits respectively. Each slot retained one. |
| Internal damage limit | 2 | 2 | Atlas II AS7-D-H and its Kerensky variant each retained 21 of 22 left-leg internal damage points. |
| Missing location | 1 | 1 | The Pavise battle station has no current SAIL location for 13 damage. It retained 550 points of aft armor damage and 12 points of docking collar damage. |
| Missing crew position | 1 | 1 | The Heavy Streak Weapon has no current crew position for the saved skills. |
| Ammunition capacity | 0 | 1 | Hunchback HBK-6N, described above. |

### Critical slots

Of 124 mismatches, 114 were differences in actuator labels such as “Upper Arm” becoming “Upper Arm Actuator.” For 73 of the 77 units, that explains every mismatch.

The other ten mismatches were hits on four Atlas AS7-A entries. The restorer deliberately keeps physical hits at their coordinates. The AC/5 ammo counter followed its unique bin from LT7 to RT9 and kept its one spent shot.

| Saved occupant | Current occupant | Hits |
| --- | --- | ---: |
| Medium laser | Heat sink | 2 |
| Heat sink | Medium laser | 1 |
| AC/5 | Heat sink | 1 |
| AC/5 | SRM 6 | 3 |
| LRM 10 | SRM 6 | 2 |
| SRM 6 | AC/5 | 1 |

### Equipment modes

Testing the 22 affected Mek entries with the omitted selections supplied directly to V2 confirmed that Core 2026 can restore and save 14 exact values on 11 Meks. Total Warfare retained 13 on 10 Meks. These include four electronic warfare settings, three MML selections, two rotary AC six-shot selections, ATM High Explosive, an active shield, a powered vibroblade and a charged mobile HPG. Only Core 2026 accepted the Merlin's Bombast Laser at Damage 16. This count excludes defaults and values that would need translation.

The remaining mode warnings involved vehicles. Neither ruleset exposed a charged PPC capacitor mode on the Kamisori A. Only Total Warfare retained the SM1's Ultra AC/20 jam.

### Movement

The [movement converter](../src/app/models/runtime/mek-movement-psr-restoration-v1.ts) defaults to requiring piloting history for runs and jumps when the V1 flag is absent. The 17 affected saves omit the flag. V1 also allowed a stationary declaration without a distance. Supplying zero in memory restored all five. The [V1 reader](../src/app/models/runtime/legacy-mek-turn-state-v1.ts) rejects `sprint`, though direct V2 reload accepted the Amarok's sprint at zero. This establishes that V2 can store the declaration. Piloting checks remain unknown.

## Scope and verification

- Replayed the two local fixture archives in `scripts/fixtures`, `mekbay.forces.json` (1,664 forces) and `mekbay.forces.drake.json` (166). The former needed its closing `]` supplied in memory. The archives were unchanged.
- All 6,804 entries used design names and instance IDs. None supplied a design UUID through `entityIdentity.uuid` or `unit`. The three skips were `BMWendigoXP_Prime` twice and `BMLokiMkIIHel_E` once. No rename aliases were applied.
- Ran the [V1 converter](../src/app/models/runtime/legacy-force-v1-converter.ts) against installed designs and round-tripped V2 storage through JSON. Location, critical slot, component, damage track, ammo and pending combat state survived the V2 round trip for 5,096 Meks and 1,114 other Classic units. For 591 Alpha Strike entries the check covered roster retention.
- Separately, Core 2026 skipped skidding on V2 reload for the Alfar AL-A1, Albatross ALB-5W and Merlin MLN-SX. Total Warfare emitted no reload warnings.
- All 38 archived aerospace fighters converted without warnings. Separate in-memory reconstructions of the reported Lightning LTN-G15 and Slayer SL-15 cases restored the expected weapons, locations, second fuselage ammo bins and pending hits in both rulesets. The exact reported save was unavailable.
