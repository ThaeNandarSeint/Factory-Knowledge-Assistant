import { dc, st, type DocSpec } from './types.js';

export const DEFECT_REPORTS: readonly DocSpec[] = [
  {
    id: 'DR-2026-004',
    name: 'BURNIN_DRIFT Cluster on Rack R3',
    docType: 'defect_report',
    station: 'ST5',
    revision: 'Closed',
    effective: '2026-01-21',
    owner: 'Reliability Engineering (ext. 4150)',
    format: 'pdf',
    body: `
## 1. Summary
Between 2026-01-12 and 2026-01-15, 14 modules failed ${st('ST5')} with ${dc('BURNIN_DRIFT')}. Twelve of the 14 had been loaded in zone 3 of burn-in rack R3. Root cause was a failed circulation fan in rack R3 zone 3, which let the zone run up to 91 °C. All 14 modules passed a repeat burn-in on a healthy rack; none were scrapped.

## 2. Problem description
| Item | Value |
|---|---|
| Station | ${st('ST5')} |
| Defect code | BURNIN_DRIFT |
| Units affected | 14 |
| Normal rate | 3–4 per week |
| Racks | R3 (12 units), R1 (2 units) |
| Models | Mixed: 400G-DR4, 400G-FR4, 100G-LR4 |

The drift was always a power drop of 0.6–0.9 dB in the last hour of burn-in. Laser bias stayed constant, so ${dc('LASER_DEGRADATION')} was ruled out.

## 3. Containment
- Rack R3 tagged out on 2026-01-15.
- All units burned in on R3 since 2026-01-10 were re-run on rack R2.

## 4. Root cause
1. Why did modules drift? Their case temperature exceeded 85 °C by up to 6 °C.
2. Why was the case temperature high? Zone 3 airflow was low.
3. Why was airflow low? The zone 3 circulation fan had seized.
4. Why was it not detected? The rack controller only alarms on the rack average temperature, not per zone.

## 5. Corrective actions
| Action | Owner | Status |
|---|---|---|
| Replace zone 3 fan on R3 | Facilities | Done 2026-01-16 |
| Add per-zone over-temperature alarm on all racks | Reliability Engineering | Done 2026-02-05 |
| Add rack check to WI-ST5-002 | Reliability Engineering | Done 2026-02-10 |
| Add drift-cluster guidance to SOP-ST5-001 | Reliability Engineering | Done 2026-02-10 |

## 6. Lessons learned
When several drift failures share a rack zone, check the rack before suspecting the modules.
`,
  },
  {
    id: 'DR-2026-019',
    name: 'SPEC_FAIL Investigation – Contaminated Test Jumper on TF-04B',
    docType: 'defect_report',
    station: 'ST4',
    revision: 'Closed',
    effective: '2026-04-08',
    owner: 'Test Engineering (ext. 4140)',
    format: 'pdf',
    body: `
## 1. Summary
During the week of 2026-03-23, ${st('ST4')} recorded 61 ${dc('SPEC_FAIL')} results against a normal level of about 10 per week. 52 of the 61 failures were tested on fixture **TF-04B**. The root cause was a contaminated and worn test jumper on TF-04B that added about 0.4 dB of TDECQ penalty. After replacing the jumper, 49 of the 52 units passed on retest. This report is the reference case for fixture-related SPEC_FAIL spikes.

## 2. Problem description
| Item | Value |
|---|---|
| Station | ${st('ST4')} |
| Defect code | SPEC_FAIL |
| Week total | 61 (normal about 10) |
| Fixture split | TF-04B 52, TF-04A 9 |
| Most affected models | TRX-400G-DR4, TRX-800G-DR8 |
| Typical failure | TDECQ 3.5–3.9 dB on one lane (limit 3.4 dB) |

The 400G-DR4 and 800G-DR8 models were hit hardest because their TDECQ margin is the smallest of the product range.

## 3. Containment
1. TF-04B tagged out on 2026-03-27; all testing moved to TF-04A.
2. All SPEC_FAIL units from TF-04B quarantined for retest.
3. Golden unit check repeated on TF-04A: passed.

## 4. Investigation
- The golden unit check on TF-04B had been skipped on two of the previous six shifts.
- End-face inspection of the TF-04B test jumper showed contamination in the cladding zone and a scratch near the core.
- The jumper mating counter read 1,140 matings, more than twice the 500-mating replacement limit.
- Retesting ten failed units on TF-04A: nine passed.

## 5. Root cause
The TF-04B test jumper was not replaced at the 500-mating limit and had not been inspected for several shifts. The contaminated, scratched end-face added a penalty that pushed marginal units over the TDECQ limit.

## 6. Corrective actions
| Action | Owner | Status |
|---|---|---|
| Replace TF-04B jumper; retest quarantined units | Test Engineering | Done 2026-03-28 |
| Make golden unit check a blocking step in the test executive | Test Engineering | Done 2026-04-15 |
| Add jumper mating counter warning at 450 matings | Test Engineering | Done 2026-04-15 |
| Add SPEC_FAIL troubleshooting checklist to SOP-ST4-001 | Test Engineering | Done 2026-04-21 |
| Add fixture-pattern escalation rule (3 per fixture per shift) | Test Engineering | Done 2026-04-21 |

## 7. How to recognise a repeat
- SPEC_FAIL concentrated on one fixture rather than spread across TF-04A and TF-04B.
- Failures are TDECQ on single lanes, with values just above the limit.
- Units pass when retested on the other fixture.

If the failures are spread evenly across both fixtures, the cause is more likely upstream (${st('ST2')} or ${st('ST3')}) and the investigation should start there.
`,
  },
  {
    id: 'DR-2026-031',
    name: 'VOID_DIE_ATTACH Excursion – Epoxy Lot EPX-2178',
    docType: 'defect_report',
    station: 'ST2',
    revision: 'Closed',
    effective: '2026-05-06',
    owner: 'Process Engineering – Die Attach (ext. 4120)',
    format: 'pdf',
    body: `
## 1. Summary
On 2026-04-28 and 2026-04-29, ${st('ST2')} first-pass yield fell from 97 % to 84 %. Almost all failures were ${dc('VOID_DIE_ATTACH')}. Every affected unit used conductive epoxy lot **EPX-2178**. The lot had absorbed moisture during a freezer door failure in the supplier's warehouse. The lot was scrapped and the supplier added humidity indicators to shipments.

## 2. Problem description
| Item | Value |
|---|---|
| Station | ${st('ST2')} |
| Defect code | VOID_DIE_ATTACH |
| Dates | 2026-04-28 to 2026-04-29 |
| FPY | 84 % (normal 97 %) |
| Typical void area | 12–25 % of die area (limit 10 %) |
| Epoxy lot | EPX-2178 on all affected units |

## 3. Containment
1. Lot EPX-2178 quarantined on 2026-04-29 at 14:00.
2. Units with voids reworked before fiber alignment (die removed and re-attached).
3. Units attached with EPX-2178 that passed X-ray were given an extra burn-in at ${st('ST5')}; none failed.

## 4. Root cause
Moisture in the epoxy boils off during cure and leaves voids. Karl Fischer testing of EPX-2178 found 0.9 % water against a supplier specification of 0.2 %. The supplier confirmed that the lot had sat in a freezer with a faulty door seal for about 18 hours.

## 5. Corrective actions
| Action | Owner | Status |
|---|---|---|
| Scrap remaining EPX-2178 syringes | Process Engineering – Die Attach | Done |
| Supplier to add humidity indicator cards to shipments | Supplier Quality | Done 2026-05-20 |
| Incoming moisture test on each new epoxy lot | Incoming Quality | Done 2026-05-15 |
| Add three-per-shift void escalation rule to SOP-ST2-001 | Process Engineering – Die Attach | Done 2026-05-18 |

## 6. How to recognise a repeat
A sudden ST2 VOID_DIE_ATTACH increase over one or two days, with all failures sharing one epoxy lot number in the defect notes, points to the epoxy lot. Quarantine the lot first and investigate second.
`,
  },
  {
    id: 'DR-2026-044',
    name: 'FIBER_MISALIGN Increase on Night Shift',
    docType: 'defect_report',
    station: 'ST3',
    revision: 'Open – monitoring',
    effective: '2026-06-02',
    owner: 'Process Engineering – Optics (ext. 4130)',
    format: 'pdf',
    body: `
## 1. Summary
Over the eight weeks to 2026-05-29, the ${dc('FIBER_MISALIGN')} rate at ${st('ST3')} on night shift C was about 1.8 times the day-shift rate. No equipment difference was found between shifts. The gap is linked to operator experience: shift C has the highest share of recently certified operators and fewer certified lead operators available for third attempts. Training actions are in place and the gap is being monitored.

## 2. Data
| Shift | First-attempt failure rate at ST3 |
|---|---|
| A (06:00–14:00) | 5 % |
| B (14:00–22:00) | 5–6 % |
| C (22:00–06:00) | 9 % |

The difference is in FIBER_MISALIGN; ${dc('LOW_COUPLING')} is about the same on all shifts.

## 3. What was ruled out
- **Equipment:** the same two alignment stations are used on all shifts. Stage calibration logs are normal.
- **UV lamp:** daily intensity readings are the same on all shifts.
- **Material:** fiber array lots are mixed across shifts.
- **Temperature:** cleanroom temperature at night is within 0.5 °C of the day value.

## 4. Root cause (probable)
Night shift operators skip the end-face inspection step of SOP-GEN-003 more often under time pressure, and have less experience recovering a slow-converging alignment. Audit findings: inspection images were missing for 11 % of night-shift alignments against 2 % on day shift.

## 5. Actions
| Action | Owner | Status |
|---|---|---|
| Re-train shift C operators on SOP-GEN-003 | Shift C lead | Done 2026-06-12 |
| Make inspection image a mandatory MES field | Manufacturing Engineering | Done 2026-06-20 |
| Extend trainee supervision period to 30 days in SOP-ST3-001 | Process Engineering – Optics | Done 2026-06-09 |
| Monthly review of ST3 failure rate by shift and operator | Process Engineering – Optics | Ongoing |

## 6. Guidance for new operators
A new operator's first-pass rate at ${st('ST3')} is normally lower for the first four to six weeks. Supervisors should compare a new operator's rate against a certified peer on the same shift, and pair them with a certified operator when their rework rate is more than twice the peer rate.
`,
  },
];
