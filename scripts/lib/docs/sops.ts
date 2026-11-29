import { MAX_ATTEMPTS } from '../domain.js';
import { dc, st, type DocSpec } from './types.js';

const REWORKS = MAX_ATTEMPTS - 1;

const revisionTable = (rows: readonly (readonly [string, string, string])[]): string =>
  [
    '| Rev | Date | Change |',
    '|---|---|---|',
    ...rows.map(([r, d, c]) => `| ${r} | ${d} | ${c} |`),
  ].join('\n');

export const SOPS: readonly DocSpec[] = [
  {
    id: 'SOP-ST1-001',
    name: 'PCBA Visual and Automated Optical Inspection',
    docType: 'sop',
    station: 'ST1',
    revision: 'D',
    effective: '2026-03-02',
    owner: 'Process Engineering – SMT (ext. 4110)',
    format: 'pdf',
    body: `
## 1. Purpose
This procedure defines how transceiver printed circuit board assemblies (PCBA) are inspected at ${st('ST1')} before any optical component is attached. Catching electrical defects here is far cheaper than after laser die attach, because a PCBA that fails later must be scrapped together with its lasers.

## 2. Scope
Applies to all product models built on the line, including the 100G, 200G, 400G and 800G families and the AOC-100G-QSFP active optical cable. Applies to all three shifts.

## 3. References
- SOP-GEN-001 ESD Control on the Assembly Line
- SOP-GEN-002 Nonconforming Material and Rework Disposition
- WI-ST1-002 AOI Program Changeover
- WI-GEN-003 Tray Handling and Traceability Scanning

## 4. Safety and ESD
Operators must wear a tested wrist strap and ESD smock. PCBAs are handled only by the board edges. Never stack bare PCBAs; they are moved in conductive trays only.

## 5. Equipment
| Item | Specification |
|---|---|
| AOI system | 3D AOI, 15 µm resolution, program per model family |
| Stereo microscope | 10x–40x, ring light |
| Tray | Conductive tray, 20 positions |
| MES terminal | Barcode scanner for serial and tray |

## 6. Procedure
### 6.1 Load and scan
1. Scan the tray barcode, then scan each PCBA serial in tray order. The MES rejects a serial that is not released to ${st('ST1')}.
2. Confirm the AOI program on screen matches the model family on the traveler. If not, stop and follow WI-ST1-002.

### 6.2 Automated inspection
1. Load the panel into the AOI conveyor with the fiducial corner leading.
2. Run the program. Typical cycle time is about 90 seconds per board.
3. Review every AOI call on the review station. Classify each call as a real defect or a false call. Do not clear a call you cannot confirm under the microscope.

### 6.3 Manual visual check
Inspect the high-speed connector edge and the laser driver area under the microscope at 20x. Look for solder bridges between the fine-pitch pads, missing passives and solder-mask damage.

## 7. Acceptance criteria
| Defect code | Condition | Disposition |
|---|---|---|
| SOLDER_BRIDGE | Any bridge between adjacent pads | Rework (touch-up) |
| MISSING_COMPONENT | Any missing placed part | Rework (hand place) |
| PCB_SCRATCH | Scratch exposing copper, or longer than 3 mm on mask | Rework or scrap per SOP-GEN-002 |

## 8. Nonconformance
Record the defect in the MES against the serial using the codes above: ${dc('SOLDER_BRIDGE')}, ${dc('MISSING_COMPONENT')}, ${dc('PCB_SCRATCH')}. The MES sets the step result to **rework**. After touch-up the board returns to ${st('ST1')} for a full re-inspection; a board may be reworked at most ${REWORKS} times at this station.

## 9. Records
AOI images for every defect call are stored for 12 months and linked to the serial number.

## 10. Revision history
${revisionTable([
  ['C', '2025-09-15', 'Added 800G AOI program family'],
  ['D', '2026-03-02', 'Limited rework to two attempts per SOP-GEN-002 rev F'],
])}
`,
  },
  {
    id: 'SOP-ST2-001',
    name: 'Laser Die Attach and Cure',
    docType: 'sop',
    station: 'ST2',
    revision: 'F',
    effective: '2026-05-18',
    owner: 'Process Engineering – Die Attach (ext. 4120)',
    format: 'pdf',
    body: `
## 1. Purpose
Defines the die attach process at ${st('ST2')}: dispensing conductive epoxy, placing laser and photodiode dies, and curing. Die attach quality determines the thermal path of the laser, and voiding under the die directly reduces laser lifetime.

## 2. Scope
All models. The epoxy type is the same for all models; the die placement program differs per model family.

## 3. References
- WI-ST2-002 Epoxy Dispensing and Cure Profile
- DR-2026-031 VOID_DIE_ATTACH Excursion – Epoxy Lot EPX-2178
- SOP-GEN-002 Nonconforming Material and Rework Disposition

## 4. Materials
| Material | Requirement |
|---|---|
| Conductive silver epoxy | Stored at -40 °C; thawed 30 min before use; pot life 4 h after thaw |
| Laser dies (EML / DML) | Kept in nitrogen cabinet until use |
| Photodiode dies | Kept in nitrogen cabinet until use |

Record the epoxy lot number and the thaw time in the MES at the start of every syringe. A syringe past its pot life must be discarded even if epoxy remains.

## 5. Procedure
### 5.1 Setup
1. Verify the die bonder placement program matches the model on the traveler.
2. Run the dispense check pattern on a glass slide and measure dot diameter. It must be 280–320 µm. Adjust dispense pressure per WI-ST2-002 if outside the range.

### 5.2 Dispense and place
1. Dispense epoxy on the die pad. Dot count and pattern are set by the program.
2. Pick and place the laser die with bond force 30 ± 5 g. Placement accuracy must be within ±5 µm.
3. Place the photodiode die using the same procedure.

### 5.3 Cure
Transfer the carrier to the cure oven within 15 minutes of the first placement. Cure profile: ramp to 150 °C, hold 60 minutes, natural cool-down. Do not open the oven during the hold.

### 5.4 Post-cure inspection
Every unit is X-rayed after cure. Void area under the laser die must not exceed 10 % of the die area, and no single void may exceed 3 % or sit under the active stripe.

## 6. Defect codes
- ${dc('VOID_DIE_ATTACH')}: most often caused by epoxy past pot life, moisture in the epoxy, or a bad epoxy lot.
- ${dc('DIE_TILT')}: usually uneven dispense or contaminated collet.
- ${dc('EPOXY_BLEED')}: dispense volume too high.

## 7. Rework
Units with **DIE_TILT** or **EPOXY_BLEED** may be reworked once by die removal and re-attach. Units with **VOID_DIE_ATTACH** may be reworked only before the fiber alignment step; voided dies are removed, the pad is cleaned with the approved solvent, and a new die is attached. A unit returns to ${st('ST2')} for full post-cure inspection after rework.

**Escalation:** if three or more VOID_DIE_ATTACH defects occur in one shift, stop using the current epoxy lot, quarantine it, and contact Process Engineering – Die Attach. This rule was added after DR-2026-031.

## 8. Revision history
${revisionTable([
  ['E', '2025-11-03', 'Tightened placement accuracy to ±5 µm'],
  ['F', '2026-05-18', 'Added three-per-shift void escalation rule (DR-2026-031)'],
])}
`,
  },
  {
    id: 'SOP-ST3-001',
    name: 'Active Fiber Alignment',
    docType: 'sop',
    station: 'ST3',
    revision: 'G',
    effective: '2026-06-09',
    owner: 'Process Engineering – Optics (ext. 4130)',
    format: 'pdf',
    body: `
## 1. Purpose
This procedure covers active alignment of the fiber array to the laser output at ${st('ST3')}, followed by UV epoxy tacking and thermal cure. Fiber alignment is the most operator-sensitive step on the line and has the highest first-pass loss of any station.

## 2. Scope
All models with a fiber array or single-fiber pigtail. Applies to all shifts. Operators must hold the ST3 alignment certification; trainees work only under supervision of a certified operator for the first 30 days.

## 3. References
- WI-ST3-002 Fiber Alignment Rework
- SOP-GEN-003 Fiber End-Face Cleaning and Inspection
- SOP-GEN-002 Nonconforming Material and Rework Disposition
- DR-2026-044 FIBER_MISALIGN Increase on Night Shift

## 4. Equipment
| Item | Specification |
|---|---|
| 6-axis alignment stage | 50 nm resolution, closed-loop |
| Optical power meter | Calibrated every 6 months |
| UV curing lamp | 365 nm, 2 W/cm², intensity checked daily |
| Fiber inspection scope | 400x, pass/fail per IEC 61300-3-35 |

## 5. Procedure
### 5.1 Preparation
1. Clean and inspect the fiber array end-face per SOP-GEN-003. A dirty end-face is the most common cause of low coupling that looks like misalignment.
2. Mount the unit in the nest and power the laser at the alignment bias current shown in the recipe.
3. Check the UV lamp intensity reading recorded for the shift. If it is not logged, measure and log it now.

### 5.2 Alignment
1. Run the coarse area scan to find first light.
2. Run the fine gradient search on X, Y and Z, then pitch and yaw.
3. The recipe stops when coupled power is within 0.1 dB of the peak for 3 consecutive reads. Peak coupling efficiency must be at least 70 %.

### 5.3 Tack and cure
1. Dispense UV epoxy at the two tack points.
2. Cure with the UV lamp for 20 seconds while the stage holds position.
3. Record the post-tack coupling. Cure shift must be no more than 0.5 dB.
4. Transfer to the thermal oven: 80 °C for 30 minutes.

## 6. Acceptance criteria
| Parameter | Limit |
|---|---|
| Peak coupling efficiency | ≥ 70 % |
| Cure shift (pre vs post tack) | ≤ 0.5 dB |
| Insertion loss after thermal cure | ≤ 1.5 dB |

## 7. Failed alignment
A failed alignment is recorded with one of these codes:
- ${dc('FIBER_MISALIGN')}: the recipe could not reach the coupling window, or post-cure loss exceeds 1.5 dB.
- ${dc('LOW_COUPLING')}: alignment converged but coupling dropped below 70 % after cure.
- ${dc('FIBER_DAMAGE')}: critical; the unit is scrapped, it is never reworked.

For FIBER_MISALIGN and LOW_COUPLING the step result is **rework** and the unit follows the rework procedure in WI-ST3-002. Summary of that procedure:
1. Remove the tack epoxy with the heated blade at 120 °C. Do not pull the fiber array.
2. Clean the fiber array end-face and the lens surface and re-inspect both per SOP-GEN-003.
3. Re-run the full alignment recipe from the coarse scan, not from the last position.
4. If the second attempt also fails, a third and final attempt requires a certified lead operator.
5. A unit that fails the third attempt is scrapped per SOP-GEN-002.

The maximum number of rework attempts at ${st('ST3')} is ${REWORKS}.

## 8. Records
The alignment log (peak power, final position, cure shift) is stored per serial number. Supervisors review the per-operator first-pass rate weekly.

## 9. Revision history
${revisionTable([
  ['F', '2026-01-12', 'Added daily UV intensity check'],
  ['G', '2026-06-09', 'Trainee supervision period extended to 30 days (DR-2026-044)'],
])}
`,
  },
  {
    id: 'SOP-ST4-001',
    name: 'Optical Specification Test',
    docType: 'sop',
    station: 'ST4',
    revision: 'E',
    effective: '2026-04-21',
    owner: 'Test Engineering (ext. 4140)',
    format: 'pdf',
    body: `
## 1. Purpose
Defines how each module is tested against its optical specification at ${st('ST4')}: transmitter average power, extinction ratio, TDECQ, and receiver sensitivity. This is the first station where the complete optical path is verified.

## 2. Scope
All models. Each model has its own limit file loaded automatically by the test executive based on the scanned serial number.

## 3. References
- WI-ST4-002 Test Fixture Calibration and Golden Unit Check
- SOP-GEN-003 Fiber End-Face Cleaning and Inspection
- DR-2026-019 SPEC_FAIL Investigation – Contaminated Test Jumper on TF-04B
- SOP-GEN-002 Nonconforming Material and Rework Disposition

## 4. Equipment
The station has two test fixtures, **TF-04A** and **TF-04B**. Each fixture has a sampling oscilloscope with optical head, an optical power meter, a variable optical attenuator, a BERT, and a set of test jumpers.

| Item | Requirement |
|---|---|
| Test jumper | Replace after 500 matings or when end-face fails inspection |
| Golden unit | One per model family, checked every shift (WI-ST4-002) |
| Fixture temperature | 25 ± 2 °C at the DUT cage |

## 5. Procedure
1. Clean and inspect the module connector end-face per SOP-GEN-003.
2. Insert the module into the fixture cage and connect the test jumper.
3. Scan the serial. The test executive loads the limits and runs the sequence: Tx power per lane, extinction ratio, TDECQ, then Rx sensitivity.
4. Typical test time is 5 minutes. Do not touch the fiber jumpers while the test runs.

## 6. Limits (400G-DR4 example)
| Parameter | Limit |
|---|---|
| Tx average power per lane | -2.9 to +4.0 dBm |
| Extinction ratio | ≥ 3.5 dB |
| TDECQ | ≤ 3.4 dB |
| Rx sensitivity (OMA) | ≤ -4.4 dBm |

## 7. Defect codes
- ${dc('SPEC_FAIL')}: used for TDECQ and receiver sensitivity failures.
- ${dc('TX_POWER_LOW')}
- ${dc('ER_LOW')}

## 8. SPEC_FAIL troubleshooting: what to check
Most SPEC_FAIL results on a good module come from the test setup, not the module. Before dispositioning a unit, check the following in order:
1. **End-faces.** Re-clean and inspect both the module connector and the test jumper end-face per SOP-GEN-003. Contamination on the jumper adds penalty to every unit tested on that fixture.
2. **Golden unit check.** Confirm the golden unit check for this shift passed on this fixture (WI-ST4-002). If it was not done, do it now before testing more units.
3. **Test jumper mating count.** Check the jumper counter. Replace the jumper if it exceeds 500 matings.
4. **Fixture temperature.** Confirm the DUT cage reads 25 ± 2 °C.
5. **Retest once.** If the unit passes on retest after steps 1–4, record the original failure as a setup issue in the MES comment.
6. **Same-lane failure.** If the unit fails again on the same lane, send it back to ${st('ST3')} with a request for an alignment check (rework).
7. **Fixture pattern.** If three or more SPEC_FAIL results occur on the same fixture within one shift, stop using that fixture, tag it out, and contact Test Engineering. Compare the failure rate between TF-04A and TF-04B in the MES defect notes: a fixture-specific pattern points to the setup, a pattern across both fixtures points to an upstream process (die attach or fiber alignment).

## 9. Rework and disposition
A module that fails may be retested after rework up to ${REWORKS} times. After the third failing attempt it is scrapped per SOP-GEN-002.

## 10. Revision history
${revisionTable([
  ['D', '2025-12-01', 'Added 800G-DR8 limit file'],
  ['E', '2026-04-21', 'Added fixture-pattern escalation (DR-2026-019)'],
])}
`,
  },
  {
    id: 'SOP-ST5-001',
    name: 'Powered Burn-in',
    docType: 'sop',
    station: 'ST5',
    revision: 'C',
    effective: '2026-02-10',
    owner: 'Reliability Engineering (ext. 4150)',
    format: 'pdf',
    body: `
## 1. Purpose
Burn-in at ${st('ST5')} screens out infant-mortality laser failures by operating every module at elevated temperature before shipment.

## 2. Scope
All models. Burn-in duration is the same for all models: 4 hours at temperature.

## 3. References
- WI-ST5-002 Burn-in Rack Loading
- DR-2026-004 BURNIN_DRIFT Cluster on Rack R3
- SOP-GEN-002 Nonconforming Material and Rework Disposition

## 4. Conditions
| Parameter | Setting |
|---|---|
| Case temperature | 85 °C ± 2 °C |
| Duration | 4 h at temperature |
| Laser bias | Nominal operating current |
| Monitoring interval | Tx power and bias every 5 minutes |

## 5. Procedure
1. Load modules into the burn-in boards per WI-ST5-002 and scan each slot.
2. Start the rack profile. The rack controller ramps to 85 °C in about 20 minutes.
3. The burn-in software logs Tx power and laser bias for every module.
4. After the profile completes and the rack has cooled below 40 °C, unload the modules.

## 6. Pass / fail criteria
- ${dc('BURNIN_DRIFT')}: Tx power changed by more than 0.5 dB between the first and last reading at temperature.
- ${dc('LASER_DEGRADATION')}: laser bias current rose more than 10 % at constant power. This is critical; the unit is scrapped.

## 7. Drift rework
A unit with BURNIN_DRIFT may run burn-in a second time. If the drift repeats, the unit is scrapped. If several units in the same rack zone drift, suspect the rack (thermal uniformity) before the modules, and follow the rack check in WI-ST5-002.

## 8. Revision history
${revisionTable([
  ['B', '2025-08-20', 'Monitoring interval reduced to 5 minutes'],
  ['C', '2026-02-10', 'Added rack-zone drift guidance (DR-2026-004)'],
])}
`,
  },
  {
    id: 'SOP-ST6-001',
    name: 'Final Quality Check and Packing',
    docType: 'sop',
    station: 'ST6',
    revision: 'B',
    effective: '2026-01-26',
    owner: 'Quality Engineering (ext. 4160)',
    format: 'pdf',
    body: `
## 1. Purpose
${st('ST6')} is the last inspection before shipment: cosmetic check, connector end-face check, label verification, and packing.

## 2. References
- WI-ST6-002 Label Verification
- SOP-GEN-003 Fiber End-Face Cleaning and Inspection
- WI-GEN-003 Tray Handling and Traceability Scanning

## 3. Procedure
1. Scan the module serial. The MES confirms that all previous stations passed. A module with an open rework is blocked.
2. Inspect the housing under the 2x magnifier lamp for scratches, dents and pull-tab damage.
3. Inspect the optical connector end-face per SOP-GEN-003. Clean once if contaminated, then re-inspect.
4. Verify the label per WI-ST6-002.
5. Insert the dust cap, place the module in an ESD bag, and pack.

## 4. Defect codes
| Code | Description | Disposition |
|---|---|---|
| LABEL_ERROR | Label serial or model does not match MES record | Relabel, re-verify |
| HOUSING_SCRATCH | Visible scratch or dent on housing | Replace housing or scrap |
| CONNECTOR_CONTAM | Contamination that does not clear after one cleaning | Return to cleaning, re-inspect |

## 5. Records
The packing record links each serial to its carton and shipping label. Cartons are sealed only after the MES confirms every serial in it.

## 6. Revision history
${revisionTable([
  ['A', '2025-06-02', 'Initial release'],
  ['B', '2026-01-26', 'Added MES block for open rework'],
])}
`,
  },
  {
    id: 'SOP-GEN-001',
    name: 'ESD Control on the Assembly Line',
    docType: 'sop',
    station: null,
    revision: 'H',
    effective: '2025-10-06',
    owner: 'Quality Engineering (ext. 4160)',
    format: 'pdf',
    body: `
## 1. Purpose
Lasers, photodiodes and laser drivers are damaged by electrostatic discharge below the level a person can feel. ESD damage is often latent: a damaged laser can pass test and fail later at the customer. This procedure defines ESD controls for all stations.

## 2. Requirements
- Every operator tests their wrist strap and footwear at the entrance tester at the start of each shift and after every break. The tester log is reviewed weekly.
- Work surfaces are grounded through a 1 MΩ resistor. Mats are checked monthly.
- Ionizers are used at ${st('ST2')} and ${st('ST3')} where dies and fibers are exposed.
- Only conductive trays and ESD bags may hold product.
- Relative humidity in the cleanroom is kept between 40 % and 60 %.

## 3. Audits
Quality Engineering audits ESD compliance monthly on every shift. A failed wrist strap test means the operator may not handle product until the strap is replaced and re-tested.

## 4. What to do after an ESD event
If an operator notices they handled product without a working strap, they must tag every unit handled since the last good test as suspect and inform the shift lead. Suspect units are re-tested at ${st('ST4')} and given an extra burn-in at ${st('ST5')}.

## 5. ESD-sensitive items by station
| Station | Most sensitive item | Typical latent failure |
|---|---|---|
| ${st('ST1')} | Laser driver IC | Higher bias current, early drift |
| ${st('ST2')} | Bare laser and photodiode dies | Laser facet damage, low output power |
| ${st('ST3')} | Powered laser during alignment | Sudden power drop during alignment |
| ${st('ST4')} | Module high-speed connector | Lane failures, poor TDECQ |
| ${st('ST5')} | Modules during board loading | Failure late in burn-in |
| ${st('ST6')} | Module during packing | Field failure at customer |

## 6. Training
All operators complete ESD awareness training before their first shift and a refresher every 12 months. The training covers how ESD damage happens, how to use the entrance tester, how to wear and check a wrist strap, and how to handle product only by its edges or housing. Operators who fail the entrance tester twice in one month repeat the training.

## 7. Visitors and maintenance staff
Visitors entering the line wear heel straps and ESD coats and are escorted. Maintenance technicians working inside equipment at ${st('ST2')} and ${st('ST3')} wear a wrist strap connected to the equipment ground point, not the bench mat.

## 8. Revision history
${revisionTable([
  ['G', '2025-03-17', 'Added ionizer requirement at ST2 and ST3'],
  ['H', '2025-10-06', 'Added ESD event procedure and station sensitivity table'],
])}
`,
  },
  {
    id: 'SOP-GEN-002',
    name: 'Nonconforming Material and Rework Disposition',
    docType: 'sop',
    station: null,
    revision: 'F',
    effective: '2026-02-23',
    owner: 'Quality Engineering (ext. 4160)',
    format: 'pdf',
    body: `
## 1. Purpose
Defines how a unit that does not pass a station is recorded, dispositioned and either reworked or scrapped, and how those results appear in the MES trace data.

## 2. Trace step results
Each visit of a unit to a station is one trace step with an attempt number (1, 2, 3) and one of three results:

| Result | Meaning |
|---|---|
| pass | The unit met all criteria at this station and moves to the next station |
| rework | The unit failed, a defect code was recorded, and it will be reworked and re-attempted at the same station |
| fail | The unit failed and was scrapped; no further attempts |

**First-pass yield (FPY)** for a station is the share of units whose first attempt at that station has result pass.

## 3. Defect recording
Every rework or fail result must have exactly one defect code from the station's code list. Free-text detail (measured values, fixture, lot numbers) goes into the defect notes.

## 4. Attempt limit
A unit may be attempted at most ${MAX_ATTEMPTS} times at any station (the first attempt plus ${REWORKS} reworks). If the third attempt does not pass, the result is fail and the unit is scrapped.

## 5. Critical defects
Defects with severity critical are never reworked. The unit is scrapped at the first occurrence. Current critical codes: ${dc('FIBER_DAMAGE')} and ${dc('LASER_DEGRADATION')}.

## 6. Material Review Board
The MRB meets daily at 09:00 and reviews scrap from the previous 24 hours and any station whose FPY fell below its target. Station FPY targets:

| Station | FPY target |
|---|---|
| ${st('ST1')} | 97 % |
| ${st('ST2')} | 96 % |
| ${st('ST3')} | 93 % |
| ${st('ST4')} | 95 % |
| ${st('ST5')} | 98 % |
| ${st('ST6')} | 98 % |

## 7. Who to contact
Questions about a disposition go to the shift lead first, then the station owner listed on the station SOP, then Quality Engineering.
`,
  },
  {
    id: 'SOP-GEN-003',
    name: 'Fiber End-Face Cleaning and Inspection',
    docType: 'sop',
    station: null,
    revision: 'D',
    effective: '2026-04-22',
    owner: 'Process Engineering – Optics (ext. 4130)',
    format: 'pdf',
    body: `
## 1. Purpose
Contamination on a fiber end-face causes insertion loss, back-reflection and test failures that look like product defects. This procedure applies everywhere a fiber end-face or optical connector is mated: ${st('ST3')}, ${st('ST4')} and ${st('ST6')}.

## 2. Rule: inspect before you connect
Never mate a connector without inspecting both sides first. Cleaning without inspection is not sufficient; a cleaner can move debris onto the core.

## 3. Cleaning method
1. **Dry clean first.** Use a one-click cleaner or a lint-free reel cleaner. One click per inspection cycle.
2. **Inspect** at 400x using the fiber scope. Evaluate the core and cladding zones against the pass/fail overlay.
3. **Wet-to-dry clean** only if dry cleaning fails twice: one drop of approved optical solvent on the wipe, wipe from wet to dry area in one motion.
4. **Re-inspect.** If it still fails after a wet-to-dry clean, the end-face may be damaged. Record CONNECTOR_CONTAM at ${st('ST6')}, or escalate to the station lead at ${st('ST3')} and ${st('ST4')}.

## 4. Pass / fail zones
| Zone | Scratches | Defects |
|---|---|---|
| Core (0–25 µm) | None | None |
| Cladding (25–115 µm) | No limit < 3 µm | None > 10 µm |
| Contact (130–250 µm) | No limit | None > 20 µm |

## 5. Test jumpers
Test jumpers at ${st('ST4')} are inspected at the start of every shift and after every 50 matings. A jumper that fails inspection after one wet-to-dry clean is replaced, not reused. Each jumper has a mating counter; it is replaced at 500 matings even if it still passes inspection.

## 6. Common contamination types
| What you see | Likely source | Action |
|---|---|---|
| Round particles in the cladding | Airborne dust, dust cap left off | Dry clean, re-inspect |
| Oily film or smear | Finger contact, solvent residue | Wet-to-dry clean |
| Dark pits in the core | Burned contamination from high optical power | Replace the jumper or scrap the part |
| Fine scratches across the core | Wiping with a used wipe, mating a dirty connector | Replace the jumper, rework or scrap the part |

## 7. Why this matters for yield
A single particle on a test jumper end-face adds loss to every module tested through it. A contaminated jumper at ${st('ST4')} can turn good modules into ${dc('SPEC_FAIL')} results for a whole shift. See DR-2026-019 for an example where a contaminated jumper on fixture TF-04B caused more than 50 false failures in one week.

## 8. Revision history
${revisionTable([
  ['C', '2025-10-20', 'Added pass/fail zone table'],
  ['D', '2026-04-22', 'Added 500-mating replacement rule for test jumpers'],
])}
`,
  },
];
