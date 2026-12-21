-- Sample data for local testing. Edit names/emails before using.
INSERT INTO members (name, avatar, colour, role, email) VALUES
  ('Mum', '👩', '#ff8fab', 'parent', 'mum@gmail.com'),
  ('Dad', '👨', '#4dabf7', 'parent', 'dad@gmail.com'),
  ('Kiddo', '🦖', '#51cf66', 'kid', NULL);

INSERT INTO tasks (member_id, title, icon, stars, days, time_of_day, sort_order) VALUES
  (3, 'Brush teeth', '🪥', 1, '0,1,2,3,4,5,6', 'morning', 1),
  (3, 'Get dressed', '👕', 1, '0,1,2,3,4,5,6', 'morning', 2),
  (3, 'Pack school bag', '🎒', 2, '1,2,3,4,5', 'morning', 3),
  (3, 'Tidy toys', '🧸', 2, '0,1,2,3,4,5,6', 'evening', 4),
  (3, 'Read a book', '📚', 2, '0,1,2,3,4,5,6', 'evening', 5),
  (3, 'Brush teeth', '🪥', 1, '0,1,2,3,4,5,6', 'evening', 6);

INSERT INTO rewards (title, icon, cost) VALUES
  ('30 min screen time', '📺', 10),
  ('Pick dinner', '🍕', 15),
  ('Park trip', '🛝', 25);

INSERT INTO events (title, start_at, remind_minutes) VALUES
  ('Swimming lesson', strftime('%Y-%m-%dT%H:%M:%fZ', 'now', '+1 day'), 60);
