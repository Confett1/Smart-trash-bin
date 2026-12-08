# Database migrations

There is no automatic migration runner. Apply files manually against the target
database, in numeric order.

## Applied

| File | Status |
|---|---|
| `001_add_admin_user_to_sessions.sql` | Not applied to Aiven; unused by current code. |
| `002_replace_glass_with_plastic_wrappers.sql.superseded` | **Superseded — do not run.** |
| `003_add_paper_materials.sql` | Applied (paper_materials present). |
| `004_deactivate_plastic_waste.sql.superseded` | **Superseded — do not run.** |
| `005_iot_command_queue.sql` | Applied to Aiven (`iot_devices`, `iot_commands`). |

## Superseded rules

Production intentionally keeps these accepted-material rules:

- `plastic_wrappers` = **40 points** (not the migration's 2).
- `plastic_waste` remains **active** (not retired).

Both files are renamed to `*.sql.superseded` so a `*.sql` glob cannot execute
them. If the 2-point / retired-waste rules are ever wanted in production,
restore the file intentionally (remove `.superseded`), review the statements,
and run it by hand.
