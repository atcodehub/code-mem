-- Reply logs from plugin <= 0.3.1 repeated the file list in their text ("Changed: a, b, c").
-- The files are already stored in the `files` column, so remove that last line from the text.
UPDATE memories
SET content = rtrim(substr(content, 1, instr(content, char(10) || 'Changed: ') - 1))
WHERE files IS NOT NULL
  AND instr(content, char(10) || 'Changed: ') > 0
  AND instr(substr(content, instr(content, char(10) || 'Changed: ') + 1), char(10)) = 0;
