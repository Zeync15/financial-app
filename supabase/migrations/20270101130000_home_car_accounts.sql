-- Two more account types, for what you own but can't spend soon:
--   home  Non-liquid (a house or other property)
--   car   Non-liquid (a car or other vehicle)
-- Both are assets, with the balance set by hand to what they are worth today.
-- Run each line on its own if your SQL editor wraps the script in a
-- transaction and complains.
alter type account_type add value if not exists 'home';
alter type account_type add value if not exists 'car';
