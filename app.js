const express = require('express');
const path = require('path');

const indexRouter = require('./routes/index');
const demoRequestRouter = require('./routes/demo-request');
const { diaryAuth, presignHandler } = require('./routes/diary');

const app = express();

app.set('view engine', 'ejs');
app.set('views', path.join(__dirname, 'views'));

// Photo Diary: auth must run BEFORE express.static so files under
// public/diary/ are never served unprotected. See DIARY.md.
app.use('/diary', diaryAuth);
app.use('/api/diary', diaryAuth);
app.get('/api/diary/presign', presignHandler);
app.get('/diary', (req, res) => res.redirect('/diary/'));
app.get('/diary/', (req, res) =>
  res.sendFile(path.join(__dirname, 'public', 'diary', 'index.html')));

app.use(express.static(path.join(__dirname, 'public')));

app.use('/api/demo-request', demoRequestRouter);
app.use('/', indexRouter);

module.exports = app;
