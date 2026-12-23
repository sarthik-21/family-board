-- Rewards are monthly star goals: a reward is "given" at most once per kid per month (Melbourne YYYY-MM).
ALTER TABLE redemptions ADD COLUMN month TEXT;
UPDATE redemptions SET month = substr(redeemed_at, 1, 7) WHERE month IS NULL;
DELETE FROM redemptions WHERE id NOT IN (SELECT MIN(id) FROM redemptions GROUP BY reward_id, member_id, month);
CREATE UNIQUE INDEX idx_redemptions_monthly ON redemptions (reward_id, member_id, month);
