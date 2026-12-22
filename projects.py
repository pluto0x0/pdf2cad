"""Local project history, independent of the desktop server's ephemeral port."""
from contextlib import closing
import json
import os
from pathlib import Path
import secrets
import sqlite3
import time


def project_path():
    home = os.environ.get('CADFLOW_DESKTOP_HOME')
    root = Path(home) if home else Path(os.environ.get('LOCALAPPDATA', Path.home())) / 'CADFlow'
    return root / 'projects.sqlite3'


def clean_name(value):
    if not isinstance(value, str) or not value.strip() or len(value) > 255 or any(ord(c) < 32 for c in value):
        raise ValueError('请填写有效的项目名称。')
    return value.strip()


class Projects:
    def __init__(self, path=None):
        self.path = path or project_path()

    def run(self, request, source=None):
        self.path.parent.mkdir(parents=True, exist_ok=True)
        with closing(sqlite3.connect(self.path, timeout=8)) as db, db:
            db.row_factory = sqlite3.Row
            db.execute('PRAGMA foreign_keys=ON')
            db.execute('PRAGMA secure_delete=ON')
            db.execute("""CREATE TABLE IF NOT EXISTS projects(
                id TEXT PRIMARY KEY, name TEXT, filename TEXT, modified INTEGER,
                revision INTEGER DEFAULT 0, page INTEGER DEFAULT 0, stage TEXT DEFAULT '已导入',
                state TEXT)""")
            # Replacing an edit snapshot should never rewrite a 60 MB PDF.
            db.execute("""CREATE TABLE IF NOT EXISTS originals(
                id TEXT PRIMARY KEY REFERENCES projects(id) ON DELETE CASCADE, data BLOB NOT NULL)""")
            return self._run(db, request, source)

    def _run(self, db, req, source):
        action, key = req.get('action'), req.get('id')
        fields = 'id,name,filename,modified,revision,page,stage'
        now = time.time_ns() // 1000000
        if action == 'list':
            return [dict(row) for row in db.execute('SELECT '+fields+' FROM projects ORDER BY modified DESC,rowid DESC')]
        if action == 'create' and source:
            key = secrets.token_hex(16)
            filename = name = clean_name(req.get('name'))
            ext = filename[-13:] if filename.lower().endswith('.cadflow.json') else Path(filename).suffix
            stem = filename[:-len(ext)] if ext else filename
            db.execute('BEGIN IMMEDIATE')
            taken = {row[0].casefold() for row in db.execute('SELECT name FROM projects')}
            n = 1
            while name.casefold() in taken:
                n += 1
                suffix = f' ({n})' + ext
                name = stem[:255-len(suffix)] + suffix
            db.execute('INSERT INTO projects(id,name,filename,modified) VALUES(?,?,?,?)', (key,name,filename,now))
            db.execute('INSERT INTO originals VALUES(?,?)', (key,source))
        elif not isinstance(key, str):
            raise ValueError('缺少项目编号。')
        elif action == 'file':
            row = db.execute('SELECT data FROM originals WHERE id=?', (key,)).fetchone()
            if not row:
                raise ValueError('找不到原图副本。')
            return row[0]
        elif action == 'open':
            row = db.execute('SELECT * FROM projects WHERE id=?', (key,)).fetchone()
            if not row:
                raise ValueError('项目已被删除，请刷新历史记录。')
            return dict(row, state=json.loads(row['state']) if row['state'] else None)
        elif action in ('save', 'delete', 'rename'):
            if action == 'save':
                state = req.get('state')
                if not isinstance(state, dict) or state.get('version') != 1 or not isinstance(state.get('states'), dict):
                    raise ValueError('无法保存该版本的项目。')
                page = state.get('page')
                if type(page) is not int or not 0 <= page < 5000:
                    raise ValueError('项目页码无效。')
                sql = 'UPDATE projects SET state=?,page=?,stage=?,modified=?,revision=revision+1'
                args = (json.dumps(state,ensure_ascii=False,separators=(',',':'),allow_nan=False),
                        page, clean_name(req.get('stage')), now)
            elif action == 'rename':
                sql, args = 'UPDATE projects SET name=?,revision=revision+1', (clean_name(req.get('name')),)
            else:
                sql, args = 'DELETE FROM projects', ()
            if not db.execute(sql+' WHERE id=? AND revision=?', (*args,key,req.get('revision'))).rowcount:
                raise ValueError('项目已在其他窗口更改或删除，请重新打开。')
            if action == 'delete':
                return {}
        else:
            raise ValueError('未知项目操作。')
        return dict(db.execute('SELECT '+fields+' FROM projects WHERE id=?', (key,)).fetchone())
