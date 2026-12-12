-- YAKAR TOP: OVERDRIVE — temel şema (MySQL 8, utf8mb4)
-- Bu dosya apps/game-server/src/db/migrate.ts tarafından sırayla uygulanır.

CREATE TABLE users (
  id             BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  username       VARCHAR(24)  NOT NULL,
  username_lc    VARCHAR(24)  NOT NULL,
  email          VARCHAR(190) NULL,
  pass_hash      VARCHAR(255) NULL,
  is_guest       TINYINT(1)   NOT NULL DEFAULT 0,
  role           ENUM('player','moderator','admin','superadmin') NOT NULL DEFAULT 'player',
  level          INT UNSIGNED NOT NULL DEFAULT 1,
  xp             INT UNSIGNED NOT NULL DEFAULT 0,
  coins          INT UNSIGNED NOT NULL DEFAULT 0,
  title          VARCHAR(48)  NULL,
  card_id        VARCHAR(48)  NULL,
  favorite_char  VARCHAR(16)  NULL,
  region         VARCHAR(24)  NULL,
  settings       JSON         NULL,
  created_at     DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP,
  last_login_at  DATETIME     NULL,
  last_ip        VARCHAR(64)  NULL,
  banned_until   DATETIME     NULL,
  ban_reason     VARCHAR(255) NULL,
  muted_until    DATETIME     NULL,
  queue_ban_until DATETIME    NULL,
  deleted        TINYINT(1)   NOT NULL DEFAULT 0,
  UNIQUE KEY uq_username (username_lc),
  UNIQUE KEY uq_email (email),
  KEY idx_role (role)
) ENGINE=InnoDB;

CREATE TABLE sessions (
  id           CHAR(64)     NOT NULL PRIMARY KEY,    -- yenileme belirtecinin SHA-256 özeti
  user_id      BIGINT UNSIGNED NOT NULL,
  kind         ENUM('game','admin') NOT NULL DEFAULT 'game',
  created_at   DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP,
  last_used_at DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP,
  expires_at   DATETIME     NOT NULL,
  ip           VARCHAR(64)  NULL,
  user_agent   VARCHAR(255) NULL,
  client       VARCHAR(16)  NULL,                     -- web / desktop
  revoked      TINYINT(1)   NOT NULL DEFAULT 0,
  KEY idx_user (user_id),
  CONSTRAINT fk_sessions_user FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
) ENGINE=InnoDB;

CREATE TABLE seasons (
  id         INT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  name       VARCHAR(64)  NOT NULL,
  starts_at  DATETIME     NOT NULL,
  ends_at    DATETIME     NOT NULL,
  active     TINYINT(1)   NOT NULL DEFAULT 0,
  created_at DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP
) ENGINE=InnoDB;

CREATE TABLE mmr (
  user_id    BIGINT UNSIGNED NOT NULL,
  mode       VARCHAR(16)  NOT NULL,                   -- ranked_1v1 ... ranked_5v5
  season_id  INT UNSIGNED NOT NULL,
  mmr        INT          NOT NULL,
  peak       INT          NOT NULL,
  games      INT UNSIGNED NOT NULL DEFAULT 0,
  wins       INT UNSIGNED NOT NULL DEFAULT 0,
  losses     INT UNSIGNED NOT NULL DEFAULT 0,
  updated_at DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (user_id, mode, season_id),
  KEY idx_board (mode, season_id, mmr),
  CONSTRAINT fk_mmr_user FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
) ENGINE=InnoDB;

CREATE TABLE player_stats (
  user_id          BIGINT UNSIGNED NOT NULL PRIMARY KEY,
  games            INT UNSIGNED NOT NULL DEFAULT 0,
  wins             INT UNSIGNED NOT NULL DEFAULT 0,
  losses           INT UNSIGNED NOT NULL DEFAULT 0,
  eliminations     INT UNSIGNED NOT NULL DEFAULT 0,
  deaths           INT UNSIGNED NOT NULL DEFAULT 0,
  assists          INT UNSIGNED NOT NULL DEFAULT 0,
  throws           INT UNSIGNED NOT NULL DEFAULT 0,
  hits             INT UNSIGNED NOT NULL DEFAULT 0,
  catches          INT UNSIGNED NOT NULL DEFAULT 0,
  perfect_catches  INT UNSIGNED NOT NULL DEFAULT 0,
  passes           INT UNSIGNED NOT NULL DEFAULT 0,
  dodges           INT UNSIGNED NOT NULL DEFAULT 0,
  damage_dealt     INT UNSIGNED NOT NULL DEFAULT 0,
  damage_taken     INT UNSIGNED NOT NULL DEFAULT 0,
  abilities_used   INT UNSIGNED NOT NULL DEFAULT 0,
  ults_used        INT UNSIGNED NOT NULL DEFAULT 0,
  mvps             INT UNSIGNED NOT NULL DEFAULT 0,
  play_time_sec    INT UNSIGNED NOT NULL DEFAULT 0,
  parkour_best_ms  INT UNSIGNED NULL,
  CONSTRAINT fk_stats_user FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
) ENGINE=InnoDB;

CREATE TABLE character_stats (
  user_id       BIGINT UNSIGNED NOT NULL,
  character_id  VARCHAR(16)  NOT NULL,
  games         INT UNSIGNED NOT NULL DEFAULT 0,
  wins          INT UNSIGNED NOT NULL DEFAULT 0,
  eliminations  INT UNSIGNED NOT NULL DEFAULT 0,
  damage_dealt  INT UNSIGNED NOT NULL DEFAULT 0,
  PRIMARY KEY (user_id, character_id),
  CONSTRAINT fk_cstats_user FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
) ENGINE=InnoDB;

CREATE TABLE matches (
  id            CHAR(36)     NOT NULL PRIMARY KEY,
  kind          VARCHAR(16)  NOT NULL,
  team_size     TINYINT UNSIGNED NOT NULL,
  arena_id      VARCHAR(24)  NOT NULL,
  region        VARCHAR(24)  NOT NULL,
  season_id     INT UNSIGNED NULL,
  started_at    DATETIME     NOT NULL,
  ended_at      DATETIME     NULL,
  duration_sec  INT UNSIGNED NOT NULL DEFAULT 0,
  winner_team   TINYINT      NULL,
  score         JSON         NULL,
  status        ENUM('running','completed','aborted') NOT NULL DEFAULT 'running',
  replay_path   VARCHAR(255) NULL,
  server_version VARCHAR(16) NOT NULL,
  highlights    JSON         NULL,
  KEY idx_started (started_at),
  KEY idx_kind (kind, team_size)
) ENGINE=InnoDB;

CREATE TABLE match_players (
  match_id      CHAR(36)     NOT NULL,
  idx           TINYINT UNSIGNED NOT NULL,
  user_id       BIGINT UNSIGNED NULL,
  name          VARCHAR(24)  NOT NULL,
  team          TINYINT      NOT NULL,
  character_id  VARCHAR(16)  NOT NULL,
  is_bot        TINYINT(1)   NOT NULL DEFAULT 0,
  bot_level     VARCHAR(8)   NULL,
  stats         JSON         NULL,
  mmr_before    INT          NULL,
  mmr_after     INT          NULL,
  xp_gain       INT          NOT NULL DEFAULT 0,
  coin_gain     INT          NOT NULL DEFAULT 0,
  won           TINYINT(1)   NOT NULL DEFAULT 0,
  mvp           TINYINT(1)   NOT NULL DEFAULT 0,
  left_early    TINYINT(1)   NOT NULL DEFAULT 0,
  afk           TINYINT(1)   NOT NULL DEFAULT 0,
  PRIMARY KEY (match_id, idx),
  KEY idx_user (user_id),
  CONSTRAINT fk_mp_match FOREIGN KEY (match_id) REFERENCES matches(id) ON DELETE CASCADE
) ENGINE=InnoDB;

CREATE TABLE match_logs (
  match_id  CHAR(36) NOT NULL PRIMARY KEY,
  log       MEDIUMTEXT NOT NULL,
  CONSTRAINT fk_ml_match FOREIGN KEY (match_id) REFERENCES matches(id) ON DELETE CASCADE
) ENGINE=InnoDB;

CREATE TABLE inventory (
  user_id      BIGINT UNSIGNED NOT NULL,
  cosmetic_id  VARCHAR(48)  NOT NULL,
  source       VARCHAR(24)  NOT NULL,                 -- shop / battlepass / reward / admin / default
  acquired_at  DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (user_id, cosmetic_id),
  CONSTRAINT fk_inv_user FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
) ENGINE=InnoDB;

CREATE TABLE loadouts (
  user_id      BIGINT UNSIGNED NOT NULL,
  character_id VARCHAR(16)  NOT NULL,
  data         JSON         NOT NULL,
  PRIMARY KEY (user_id, character_id),
  CONSTRAINT fk_lo_user FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
) ENGINE=InnoDB;

CREATE TABLE battle_pass (
  user_id    BIGINT UNSIGNED NOT NULL,
  season_id  INT UNSIGNED NOT NULL,
  xp         INT UNSIGNED NOT NULL DEFAULT 0,
  premium    TINYINT(1)   NOT NULL DEFAULT 0,
  claimed    JSON         NOT NULL,
  PRIMARY KEY (user_id, season_id),
  CONSTRAINT fk_bp_user FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
) ENGINE=InnoDB;

CREATE TABLE economy_tx (
  id         BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  user_id    BIGINT UNSIGNED NOT NULL,
  delta      INT          NOT NULL,
  balance    INT UNSIGNED NOT NULL,
  reason     VARCHAR(32)  NOT NULL,
  ref        VARCHAR(64)  NULL,
  created_at DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP,
  KEY idx_user (user_id, created_at),
  CONSTRAINT fk_tx_user FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
) ENGINE=InnoDB;

CREATE TABLE friends (
  user_id    BIGINT UNSIGNED NOT NULL,
  friend_id  BIGINT UNSIGNED NOT NULL,
  status     ENUM('pending','accepted','blocked') NOT NULL,
  created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (user_id, friend_id),
  KEY idx_friend (friend_id),
  CONSTRAINT fk_fr_user FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE,
  CONSTRAINT fk_fr_friend FOREIGN KEY (friend_id) REFERENCES users(id) ON DELETE CASCADE
) ENGINE=InnoDB;

CREATE TABLE reports (
  id          BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  reporter_id BIGINT UNSIGNED NOT NULL,
  target_id   BIGINT UNSIGNED NOT NULL,
  match_id    CHAR(36) NULL,
  reason      ENUM('cheating','toxicity','afk','griefing','name','other') NOT NULL,
  details     VARCHAR(1000) NULL,
  status      ENUM('open','reviewing','resolved','dismissed') NOT NULL DEFAULT 'open',
  handled_by  BIGINT UNSIGNED NULL,
  resolution  VARCHAR(500) NULL,
  created_at  DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at  DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  KEY idx_status (status, created_at),
  KEY idx_target (target_id)
) ENGINE=InnoDB;

CREATE TABLE sanctions (
  id          BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  user_id     BIGINT UNSIGNED NOT NULL,
  type        ENUM('warn','mute','queue_ban','ban','leave_penalty') NOT NULL,
  reason      VARCHAR(255) NOT NULL,
  starts_at   DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  ends_at     DATETIME NULL,
  created_by  BIGINT UNSIGNED NULL,               -- NULL = sistem
  revoked     TINYINT(1) NOT NULL DEFAULT 0,
  KEY idx_user (user_id),
  CONSTRAINT fk_sanc_user FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
) ENGINE=InnoDB;

CREATE TABLE leave_penalties (
  user_id     BIGINT UNSIGNED NOT NULL PRIMARY KEY,
  strikes     INT UNSIGNED NOT NULL DEFAULT 0,
  last_strike DATETIME NULL,
  CONSTRAINT fk_lp_user FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
) ENGINE=InnoDB;

CREATE TABLE audit_logs (
  id          BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  admin_id    BIGINT UNSIGNED NOT NULL,
  action      VARCHAR(48)  NOT NULL,
  target_type VARCHAR(24)  NULL,
  target_id   VARCHAR(64)  NULL,
  details     JSON         NULL,
  ip          VARCHAR(64)  NULL,
  created_at  DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  KEY idx_created (created_at),
  KEY idx_admin (admin_id)
) ENGINE=InnoDB;

CREATE TABLE announcements (
  id         INT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  title      VARCHAR(120) NOT NULL,
  body       TEXT NOT NULL,
  kind       ENUM('news','patch','event','maintenance') NOT NULL DEFAULT 'news',
  published  TINYINT(1) NOT NULL DEFAULT 0,
  pinned     TINYINT(1) NOT NULL DEFAULT 0,
  author_id  BIGINT UNSIGNED NULL,
  created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  starts_at  DATETIME NULL,
  ends_at    DATETIME NULL
) ENGINE=InnoDB;

CREATE TABLE balance_overrides (
  target      VARCHAR(48) NOT NULL PRIMARY KEY,   -- karakter id veya karakter_id:yetenek_id
  data        JSON NOT NULL,
  active      TINYINT(1) NOT NULL DEFAULT 1,
  updated_by  BIGINT UNSIGNED NULL,
  updated_at  DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP
) ENGINE=InnoDB;

CREATE TABLE arena_config (
  arena_id    VARCHAR(24) NOT NULL PRIMARY KEY,
  enabled     TINYINT(1) NOT NULL DEFAULT 1,
  in_ranked   TINYINT(1) NOT NULL DEFAULT 1,
  weight      INT UNSIGNED NOT NULL DEFAULT 100,
  updated_at  DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP
) ENGINE=InnoDB;

CREATE TABLE cosmetic_config (
  cosmetic_id VARCHAR(48) NOT NULL PRIMARY KEY,
  price       INT UNSIGNED NULL,
  enabled     TINYINT(1) NOT NULL DEFAULT 1,
  featured    TINYINT(1) NOT NULL DEFAULT 0,
  updated_at  DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP
) ENGINE=InnoDB;

CREATE TABLE server_settings (
  k          VARCHAR(48) NOT NULL PRIMARY KEY,
  v          JSON NOT NULL,
  updated_by BIGINT UNSIGNED NULL,
  updated_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP
) ENGINE=InnoDB;

CREATE TABLE tournaments (
  id          INT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  name        VARCHAR(80) NOT NULL,
  team_size   TINYINT UNSIGNED NOT NULL,
  max_teams   SMALLINT UNSIGNED NOT NULL DEFAULT 8,
  status      ENUM('draft','registration','running','finished','cancelled') NOT NULL DEFAULT 'draft',
  arena_pool  JSON NULL,
  bracket     JSON NULL,
  starts_at   DATETIME NULL,
  created_by  BIGINT UNSIGNED NULL,
  created_at  DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP
) ENGINE=InnoDB;

CREATE TABLE tournament_teams (
  id            INT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  tournament_id INT UNSIGNED NOT NULL,
  name          VARCHAR(32) NOT NULL,
  captain_id    BIGINT UNSIGNED NOT NULL,
  members       JSON NOT NULL,
  seed          SMALLINT UNSIGNED NULL,
  created_at    DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  UNIQUE KEY uq_team (tournament_id, name),
  CONSTRAINT fk_tt_t FOREIGN KEY (tournament_id) REFERENCES tournaments(id) ON DELETE CASCADE
) ENGINE=InnoDB;

CREATE TABLE error_logs (
  id         BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  source     ENUM('server','client','room') NOT NULL,
  level      ENUM('warn','error','fatal') NOT NULL DEFAULT 'error',
  message    VARCHAR(500) NOT NULL,
  stack      TEXT NULL,
  context    JSON NULL,
  user_id    BIGINT UNSIGNED NULL,
  created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  KEY idx_created (created_at)
) ENGINE=InnoDB;

CREATE TABLE server_nodes (
  id          VARCHAR(64) NOT NULL PRIMARY KEY,
  region      VARCHAR(24) NOT NULL,
  url         VARCHAR(255) NOT NULL,
  version     VARCHAR(16) NOT NULL,
  started_at  DATETIME NOT NULL,
  last_seen   DATETIME NOT NULL,
  players     INT UNSIGNED NOT NULL DEFAULT 0,
  rooms       INT UNSIGNED NOT NULL DEFAULT 0,
  cpu_pct     FLOAT NOT NULL DEFAULT 0,
  mem_mb      FLOAT NOT NULL DEFAULT 0,
  tick_avg_ms FLOAT NOT NULL DEFAULT 0,
  tick_max_ms FLOAT NOT NULL DEFAULT 0
) ENGINE=InnoDB;

INSERT INTO seasons (name, starts_at, ends_at, active) VALUES ('Sezon 1: Ateşleme', '2026-12-01 00:00:00', '2027-03-01 00:00:00', 1);
