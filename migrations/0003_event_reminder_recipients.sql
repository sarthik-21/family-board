-- Who gets the email reminder for an event (no rows = every parent with an email, as before)
CREATE TABLE event_reminder_recipients (
  event_id  INTEGER NOT NULL REFERENCES events(id) ON DELETE CASCADE,
  member_id INTEGER NOT NULL REFERENCES members(id) ON DELETE CASCADE,
  PRIMARY KEY (event_id, member_id)
);
