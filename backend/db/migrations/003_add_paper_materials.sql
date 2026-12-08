-- Migration: Add paper materials category
-- Covers paper cups and other paper recyclables under one material code.

INSERT INTO accepted_materials (code, label, points, is_active) VALUES
  ('paper_materials', 'Paper Materials', 2, 1)
ON DUPLICATE KEY UPDATE
  label = VALUES(label),
  points = VALUES(points),
  is_active = VALUES(is_active);
