-- Outbound IoT command queue.
-- The ESP32 is behind NAT and communicates outbound-only. The cloud enqueues
-- commands here; the device claims them on its next heartbeat and acknowledges
-- the result.

CREATE TABLE IF NOT EXISTS iot_devices (
  mac_address             VARCHAR(32)  NOT NULL,
  local_ip                VARCHAR(64)  NULL,
  uno_linked              TINYINT(1)   NULL,
  status                  VARCHAR(32)  NULL,
  waste_in_chute          TINYINT(1)   NULL,
  bin_full                TINYINT(1)   NULL,
  recyclable_fill_percent TINYINT UNSIGNED NULL,
  last_seen_at            DATETIME(3)  NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  created_at              DATETIME(3)  NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  updated_at              DATETIME(3)  NOT NULL DEFAULT CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3),
  PRIMARY KEY (mac_address),
  KEY idx_iot_devices_last_seen (last_seen_at)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS iot_commands (
  id           BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  mac_address  VARCHAR(32)     NOT NULL,
  command      ENUM('DROP','DISPENSE','MAINTENANCE','RESET_NOW') NOT NULL,
  payload_json JSON            NULL,
  status       ENUM('PENDING','CLAIMED','COMPLETED','FAILED') NOT NULL DEFAULT 'PENDING',
  result_json  JSON            NULL,
  created_at   DATETIME(3)     NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  claimed_at   DATETIME(3)     NULL,
  completed_at DATETIME(3)     NULL,
  PRIMARY KEY (id),
  KEY idx_iot_commands_pending (mac_address, status, created_at),
  KEY idx_iot_commands_created (created_at),
  CONSTRAINT fk_iot_commands_device
    FOREIGN KEY (mac_address) REFERENCES iot_devices (mac_address) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
