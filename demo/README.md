# Syllabase demo

`syllabase.al/demo/`: the real pages over invented data. Nothing here is a copy of the site: each address loads the live page and scripts, so an update to Syllabase reaches the demo by itself.

- `index.html`, `courses/`, `exam/`, `timetable/`, `upload/`, and the lecturers' pages `university/bplaku/`, `college/eriselda/`, `institution/kejsi/`: only addresses. Each names the live page it shows.
- `sample.js`: the people, courses, exams and files. All dates follow the day it is opened.
- `backend.js`: stands in for Supabase, with the same rules. It keeps the visitor's changes in their own browser, under names that start with `syllabase-demo:`, and makes a fresh sample after 3 days or with Start again. A new database function that a page calls needs its counterpart here (`rpc`); until then the page gets "Could not find the function".
- `demo.js`: opens the live page, makes one institution's words general (`WORDS`), keeps links inside the demo, and adds the bar.
- `file.html`, `files.js`: the sample's files.

The page's own security rule (`connect-src`) refuses any connection to the database. `?as=lecturer` or `?as=student` opens the demo as that person. The holidays and the cat stay out of it.
