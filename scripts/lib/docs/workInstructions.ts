import { dc, st, type DocSpec } from './types.js';

export const WORK_INSTRUCTIONS: readonly DocSpec[] = [
  {
    id: 'WI-ST3-002',
    name: 'Fiber Alignment Rework',
    docType: 'work_instruction',
    station: 'ST3',
    revision: 'C',
    effective: '2026-06-09',
    owner: 'Process Engineering – Optics (ext. 4130)',
    format: 'md',
    body: `
## Purpose
Step-by-step rework of a unit that failed alignment at ${st('ST3')} with ${dc('FIBER_MISALIGN')} or ${dc('LOW_COUPLING')}. Parent procedure: SOP-ST3-001. Never use this instruction for ${dc('FIBER_DAMAGE')}; those units are scrapped.

## Before you start
- Confirm the MES shows the step result **rework** for this serial. Do not rework a unit that has not been recorded.
- Check the attempt number. Attempt 2 may be done by any certified operator. Attempt 3 must be done by a certified lead operator.
- Allow the unit to cool to room temperature if it just left the thermal oven.

## Tools
- Heated blade, set to 120 °C
- Fiber inspection scope (400x)
- One-click cleaner and lint-free wipes
- Approved optical solvent

## Steps
1. Mount the unit in the rework nest. Do not mount it in the alignment nest yet.
2. Soften the two UV tack points with the heated blade for 10 seconds each. Lift the fiber array straight up with the vacuum tweezers. Never pull sideways: that cracks the ferrule.
3. Remove the residual epoxy from the substrate with the blade. Leave no ridge taller than 20 µm.
4. Clean the fiber array end-face and the lens surface per SOP-GEN-003, then inspect both at 400x.
5. If you see a chip or crack on the fiber array, stop. Record FIBER_DAMAGE and scrap the unit.
6. Move the unit to the alignment nest and run the full alignment recipe starting from the coarse scan. Do not start from the last saved position, because the epoxy removal changes the height.
7. Tack and cure exactly as in SOP-ST3-001 section 5.3.
8. Record the new peak coupling and cure shift. The MES creates the next attempt automatically.

## If the rework attempt fails
- After a failed attempt 2: tag the unit for the lead operator and leave it in the rework rack.
- After a failed attempt 3: the MES records result **fail** and the unit is scrapped per SOP-GEN-002.

## Common causes of repeated misalignment
| Symptom | Likely cause | Action |
|---|---|---|
| Coupling never exceeds 60 % | Dirty lens or fiber | Repeat step 4 with wet-to-dry clean |
| Good peak, large cure shift | Old UV epoxy or low lamp intensity | Check epoxy expiry and UV log |
| Peak drifts during search | Stage not settled, vibration | Check stage air supply, wait 2 min |
`,
  },
  {
    id: 'WI-ST4-002',
    name: 'Test Fixture Calibration and Golden Unit Check',
    docType: 'work_instruction',
    station: 'ST4',
    revision: 'D',
    effective: '2026-04-21',
    owner: 'Test Engineering (ext. 4140)',
    format: 'md',
    body: `
## Purpose
Every shift, each fixture at ${st('ST4')} (TF-04A and TF-04B) is checked with a golden unit, a module with known, stable optical values. This catches fixture drift and contaminated jumpers before they create false ${dc('SPEC_FAIL')} results.

## When
- At the start of every shift, before testing product.
- After replacing a test jumper.
- After three or more SPEC_FAIL results on one fixture in one shift (SOP-ST4-001 section 8).

## Steps
1. Inspect and clean the test jumper per SOP-GEN-003.
2. Insert the golden unit for the model family being tested.
3. Run the test sequence in golden mode.
4. Compare each reading against the golden unit's reference values on its tag.

## Acceptance
| Parameter | Allowed deviation from reference |
|---|---|
| Tx average power | ± 0.3 dB |
| Extinction ratio | ± 0.3 dB |
| TDECQ | ± 0.2 dB |
| Rx sensitivity | ± 0.3 dB |

## If the golden unit fails
1. Replace the test jumper and repeat once.
2. If it still fails, tag out the fixture and test on the other fixture only.
3. Contact Test Engineering. Do not adjust oscilloscope or attenuator settings yourself.

## Monthly calibration
Test Engineering calibrates the optical power meter and the oscilloscope optical head monthly. The calibration sticker shows the due date. A fixture past its due date must not be used.
`,
  },
  {
    id: 'WI-ST2-002',
    name: 'Epoxy Dispensing and Cure Profile',
    docType: 'work_instruction',
    station: 'ST2',
    revision: 'B',
    effective: '2026-05-18',
    owner: 'Process Engineering – Die Attach (ext. 4120)',
    format: 'md',
    body: `
## Purpose
How to prepare conductive epoxy and verify the dispense at ${st('ST2')}. Parent procedure: SOP-ST2-001.

## Thawing
1. Take one syringe from the -40 °C freezer. Record the lot number and time in the MES.
2. Leave it upright in the thaw rack for 30 minutes. Do not warm it by hand.
3. Wipe condensation from the outside of the syringe before installing it.

## Dispense check
1. Run the check pattern on a glass slide.
2. Measure five dots with the vision system. Target diameter 300 µm; allowed 280–320 µm.
3. Adjust pressure in steps of 0.1 bar: increase for small dots, decrease for large dots. Re-run the check after each change.

## Pot life
The syringe expires 4 hours after thaw. The MES warns at 3 h 30 min. Discard an expired syringe even if epoxy remains.

## Cure oven profile
| Segment | Setting |
|---|---|
| Ramp | 10 °C per minute to 150 °C |
| Hold | 60 minutes at 150 °C |
| Cool | Natural, door closed, until below 60 °C |

## Signs of a bad epoxy lot
- Void calls on X-ray for several units in a row, all from the same syringe or lot.
- Dots that spread or string during the check pattern.

If you suspect a lot, quarantine all syringes of that lot and inform Process Engineering – Die Attach. See DR-2026-031 for an example.
`,
  },
  {
    id: 'WI-ST1-002',
    name: 'AOI Program Changeover',
    docType: 'work_instruction',
    station: 'ST1',
    revision: 'A',
    effective: '2025-09-15',
    owner: 'Process Engineering – SMT (ext. 4110)',
    format: 'md',
    body: `
## Purpose
How to change the AOI program at ${st('ST1')} when the next tray is a different model family.

## Steps
1. Finish and unload the current tray. Never mix model families in the AOI buffer.
2. In the AOI software select **Program → Load** and choose the family: 100G, 200G, 400G, 800G or AOC.
3. Run the first board of the new tray in teach-check mode and confirm every fiducial is found.
4. Review the first five boards with extra care; false calls are more common right after a changeover.
5. Record the changeover in the shift log.

## Troubleshooting
| Symptom | Action |
|---|---|
| Fiducial not found | Clean the board fiducials, check board orientation |
| Many false SOLDER_BRIDGE calls | Confirm the correct family program is loaded |
| Program missing from the list | Contact Process Engineering – SMT |
`,
  },
  {
    id: 'WI-ST5-002',
    name: 'Burn-in Rack Loading and Rack Check',
    docType: 'work_instruction',
    station: 'ST5',
    revision: 'C',
    effective: '2026-02-10',
    owner: 'Reliability Engineering (ext. 4150)',
    format: 'md',
    body: `
## Purpose
How to load burn-in racks R1–R4 at ${st('ST5')} and how to check a rack when drift failures cluster.

## Loading
1. Inspect each burn-in board slot for bent pins before loading.
2. Insert modules fully until the latch clicks. Half-inserted modules read low power and cause false ${dc('BURNIN_DRIFT')} results.
3. Scan the board, then each slot, so every serial is linked to its rack, board and slot.
4. Close the rack door before starting the profile.

## Rack check (drift cluster)
Run this check if three or more modules on the same rack zone show BURNIN_DRIFT in one run:
1. Download the zone thermocouple log. All zones must stay within 85 ± 2 °C.
2. Check the airflow filter. Replace it if visibly loaded.
3. Run the rack with the thermal test board for one hour and compare zone readings.
4. If a zone is out of tolerance, tag out the rack and contact Reliability Engineering.

Example: DR-2026-004 found a blocked fan on rack R3 that caused a drift cluster in zone 3.
`,
  },
  {
    id: 'WI-ST6-002',
    name: 'Label Verification',
    docType: 'work_instruction',
    station: 'ST6',
    revision: 'A',
    effective: '2026-01-26',
    owner: 'Quality Engineering (ext. 4160)',
    format: 'md',
    body: `
## Purpose
Prevent ${dc('LABEL_ERROR')} escapes at ${st('ST6')}.

## Steps
1. Scan the 2D code on the module label.
2. The MES compares serial number and model code with the unit record. Both must match.
3. Read the human-readable text and confirm it matches the 2D code.
4. Check print quality: no smearing, no missing characters, label straight within 1 mm.

## If it does not match
- Remove the label, print a new one from the MES reprint screen, and verify again.
- If the MES model does not match the physical module (for example a 400G-FR4 housing with a 400G-DR4 record), stop and contact Quality Engineering. That is a traceability issue, not a label issue.
`,
  },
  {
    id: 'WI-GEN-003',
    name: 'Tray Handling and Traceability Scanning',
    docType: 'work_instruction',
    station: null,
    revision: 'B',
    effective: '2025-11-10',
    owner: 'Manufacturing Engineering (ext. 4100)',
    format: 'md',
    body: `
## Purpose
Every unit travels the line in a conductive tray of 20 positions (TRAY-001 to TRAY-040). Correct scanning keeps the trace history complete for every serial.

## Rules
- Scan the tray, then scan each unit in position order, at every station.
- Never move a unit between trays without a tray transfer in the MES.
- A unit sent to rework leaves its tray and goes into the station rework rack. It is scanned back into a tray after rework.
- Empty trays are cleaned with an ESD-safe wipe weekly.

## Lost or unreadable serial
Do not hand-type a serial you cannot read. Put the unit in the quarantine bin and inform the shift lead, who will identify it from the tray history.
`,
  },
];
