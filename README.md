# syllabase
A central platform where lecturers publish and share course materials, syllabi and teaching resources.

This guide records how accounts, lecturer websites and updates work.
Course content and permissions are stored in one Supabase project. The central
website serves the application; lecturers display their assigned courses on
their own websites through an uploaded `index.html` file.

[Accounts](#accounts-and-permissions) · [Lecturer websites](#lecturer-websites) · [Exams](#exams) · [Maintenance](#maintenance) · [Files](#file-reference) · [Troubleshooting](#troubleshooting)

## Accounts and permissions

### Add someone

Open the site root (`/`), sign in with Google, then select your photo and name in the top bar to open **Settings**.

1. Choose **Add account** and enter the person's Google sign-in email.
2. Select their role: **Admin**, **Lecturer** or **Student**.
3. Select their courses. For a Lecturer or Student, these are the courses they
   can work on. An Admin can edit every course; their selection is a personal
   list (see [My courses](#my-courses-and-the-main-course-page)).
4. Save. They can now sign in using that Google account.

**Names come from Google.** You can add someone before their first sign-in;
their email is shown until their Google name is available. Adding an account does
not send an invitation email. See [Profiles](#profiles) for display names and photos.

### Signing in and out

**One sign-in for all pages.** Signing in with Google on any page of `syllabase.al` signs in
on all of them: the homepage, the editor, the timetable panel, the course pages (lecturer
folders such as `/bplaku/` too), [uploads](#uploads) and [exams](#exams). Signing out ends it
on all of them. A lecturer's website on its own domain has a second one, for its own pages:
browsers keep each domain's sign-in apart.

**Where it leads.** An account from Settings gets the editor. Anyone else is a student: the
homepage shows their photo in the corner instead of **Sign in**, and the course list starts on **My
courses**, those whose [class lists](#students) have their email. On no class list, the homepage
(and the exam page) says "You are not registered in any courses yet." with their email and a
**Sign out** button. On course pages their
courses come first, and one of them opens when the address names none. The photo's menu has
their courses, their exams and **Sign out**.

**Google's prompt** shows only on the homepage and its `?manage`, while signed out; never on course
pages, exams, uploads, the timetable or lecturers' websites, whatever a page asks for
(`prompt` in [js/account.js](js/account.js)). The one Google account that has signed in here
before goes on by itself; with several, it waits for a choice. It always waits for a click
after **Sign out** and after a lecturer's hour without use. The **Sign in** button always asks
which account to use.

**An hour without use signs out.** The hour counts across all pages and tabs, including closed
ones. So a page opened the next day starts signed out, even if the tab stayed open or the
computer slept. Unsaved changes, and an exam being taken, keep the person signed in, so the
timeout never loses work. A student on their own phone stays signed in for 30 days without use.

**Sign out** ends the sign-in in this browser, not on other devices. It doesn't sign the
browser out of Google: on a shared computer, sign out of Google too.

### What each role can do

| Role | Courses | Editable content | Course actions |
|---|---|---|---|
| **Admin** | All, including future courses | Everything | Create, archive, restore, delete |
| **Lecturer** | Assigned courses | Everything except Course Identity and Dates | Archive |
| **Student** | Assigned courses | Modules, Assignments, Announcements and grading [exams](#exams); opens [uploads](#uploads) | None |

Students can read the other tabs. Restricted controls are disabled, and Supabase
checks permissions on every write, including requests made outside the editor.

**Settings access:**

- **Admins** manage all accounts, roles and assignments. At least one Admin must remain.
- **Lecturers** see their own profile and all active Students. They can select an
  existing Student or use **Add student**, then assign only their own courses.
- **Students** see only their own account, to edit their [profile](#profiles).

> **Removing a student's access as a Lecturer** removes only the assignments
> for that lecturer's courses. The student stays listed and keeps access granted
> by other lecturers. Only an Admin can remove the whole account.

### Assign or remove courses

Select the person in Settings, check or uncheck their courses, then save.
Use the search and **Active**, **Archived**, **All** or **Assigned** filters to
find the right course and semester, or the **Programme**, semester, year and
lecturer pills. The search matches the course code, name, semester, year, its
[programmes](#programmes) and the [lecturers](#lecturers-on-course-pages)
assigned to it. The sidebar has the same search.

Active and archived offerings have separate assignments. Archiving or restoring
a course moves its assignments with it. After an access change, reload an open
editor to refresh the controls; the database already uses the new permissions.

### My courses and the main course page

Admins can select courses too. Selecting them does not restrict what an Admin
can edit:

- **Sidebar:** an Admin with selected courses sees them under **My courses**.
  **All courses** lists every course again. The choice is remembered in that browser.
- **New courses:** the [New Course](#new-courses) dialog ticks you as a lecturer
  when you keep a course list, so the course joins it. Untick to leave it out.
- **Main course page:** `/courses/` lists the courses selected for the
  account configured as the main page owner in Supabase,
  in the same way a lecturer's website lists their assigned courses. Settings
  marks that account. While it has no courses selected, the page lists every course.

The main page only opens courses in that list. Links to other courses on
`/courses/#…` stop working; share those from the lecturer's own website instead.

### Profiles

Select your photo and name in the top bar, then your account in Settings.

- **Display name:** shown on course pages instead of the Google name. Leave it
  empty to use the Google name.
- **Photo address:** an `https://…` image shown instead of the Google photo.
  Leave it empty to use the Google photo.
- **Holiday decorations** (lecturers and Admins, under **Teaching website**): on
  their course page and in their editor. On unless unticked. A course shared by two lecturers has them on the page of the one who has them on, and not
  on the other's. See [The holidays](#after-upload).

Everyone can edit their own profile, and Admins can edit anyone's. A Lecturer
cannot edit a Student's name or photo. An account with no name to show is left
off course pages; its email is never shown there.

### Lecturers on course pages

A course's lecturers are the **Lecturer** and **Admin** accounts assigned to it
in Settings. The course header shows their display names and photos, on the
main page, lecturer websites and in the editor. Names are not links. The Info
tab lists them read-only; change them in Settings.

Lecturers are listed by title everywhere: Prof. (Dr.), Assoc. Prof. (Dr.), Dr. or
PhD, then Mr/Ms/Mrs/MSc/MA/PM, then BA/BSc, and names without a title last; A–Z by
name within each. Titles count at the start of the name or after a comma.

Lecturer entries saved in older versions of the Info tab are kept, and are shown
only for a course nobody is assigned to yet.

### Programmes

Courses belong to study programmes (`BA CE`, `MSc CE`, `PICD ARCH`…), one or
several: a course shared by two degrees belongs to both. Only Admins change them.

- **Keep the list** in Settings: **Study programmes**, below the staff, opens
  the programmes, with **Add programme** at the top and **Staff** above the list
  to go back (as does the header's back arrow, which otherwise closes Settings).
  Each has a code and a full name. **Rename** to correct one; every
  course follows. **Archived** keeps a programme
  on its courses but stops offering it for others. **Delete** only removes one made
  by mistake; its courses lose it and keep their other programmes.
- **File courses** under a programme by ticking them there, or on a course's Info
  tab (Programmes, part of Course Identity) and in the New Course dialog, where a
  programme is required. Type in the Programmes box to search: `ce` lists BA CE,
  BA CEN and MSc CE; arrows and Enter choose.

Programmes show wherever courses are listed:

| Where | What |
|---|---|
| Course header (editor, course pages) | A chip per programme, with the graduation cap, after the semester |
| Sidebar | Grouped under each programme, once the courses span two or more; courses without one under Other |
| Course page tabs | Clustered inline after each programme's code, once the lecturer's courses span two or more, so grouping adds no rows |
| Course page archive | One academic year at a time, chosen from its list (it opens on the open course's year). Its semesters sit on one row, each labelled once, and the row swipes on a phone. Each course shows once. Programme pills (All, BA CE…) narrow it to one programme when the archive spans two or more. Back (the browser's, or a phone's gesture) returns to the current courses in one step, whichever archived courses were opened; a **Back** button shows only when the archive was opened from a link, or with an accessibility setting on (reduced motion, more contrast, high-contrast colours) |
| Settings | A Programme filter, and each course's programme codes |
| Homepage course list | A Programme list beside the term, and the codes after each name |

A course shared by two programmes is listed under each. The entry you chose is
selected; the other stands back (outlined) and, when tapped, says the course is
already selected under the other programme.

Programmes are listed A–Z by code, and every search also matches their codes and
names. They are labels: their text can't be selected. They need [supabase/teaching/programmes.sql](supabase/teaching/programmes.sql),
run once in the Supabase SQL editor. It brings Stando's programmes with the same
ids, and files CE 213 and CHM 103 under BA CE as Stando does. Until then, nothing
about programmes is shown.

### Previewing a course

**Preview**, beside Archive and Delete on the course header, opens the course's
public page in a new tab, for every role. Which page depends on where you signed in:

1. On a lecturer's website: that website, when the course is one of that lecturer's.
2. Otherwise your own lecturer page, if the course is assigned to you.
3. Otherwise the page of another lecturer assigned to it.
4. Otherwise the main course page (`/courses/`), if it lists the course.

When none of these shows the course, Preview stays dimmed.

### What students see on a course page

- **Coming up:** under the announcements, the course's listed exams and the hand-ins due in the
  next two weeks (uploads and PigeonFiles), by date. A hand-in's row leads to it.
- **An assignment's weight** (20%) is beside its title, when it has one.
- **Links to a module:** each module and assignment has its own address, such as
  `/courses/#CHM_103/lab-1-titration`, which opens it. It comes from the title, so a new title
  makes a new address; the old one then opens the course at its top. Copy it from the module's
  **⋯ → Copy link** in the editor, or from the address bar after choosing the module in the
  page's navigation.
- **Search** covers modules, files, descriptions, fun facts and project groups with their
  members, with or without accents (`mucollari` finds Muçollari). Modules open on what was
  found, and go back to how they were after the search.
- On a phone, files scroll sideways within a module, except beside a hand-in: there the cards
  are one under the other, so **Submit** is always in view.

### The tab toolbar

Each tab's toolbar (Save, Add module…) floats below the top bar as you scroll, each
button keeping its colours with a soft shadow over the cards. While it floats, Preview joins it
before the Add buttons (or the ⋯ menu). **Save** stays grey while the tab has
nothing to save, and steps out of the floating toolbar altogether.

**Fold all**, in the ⋯ menu of Modules and Assignments, leaves only the headers, to find or drag
one among many; the arrow on a header folds just that one. Folding changes nothing for students, and
each browser remembers it per course.

The tab stays as you go from course to course (from **Info** of one to **Info** of the next)
and is kept for your next visit. An open exam gives way to the other course's list of exams; the
question pool stays open. What an **Add** button or a pencil opens scrolls into view: whole when
it fits, else from its top.

The browser tab is named after the open course and tab (`CE 213 · Exams – Syllabase`), with
a dot in front while the tab has unsaved changes. **/** jumps to the search on screen: the
open dialog's, else the tab's (students, grades, the question pool), else the course list's.
On a course page **/** jumps to its search too.

On a phone the tabs stay on one line and swipe sideways. Rows that swipe (tabs,
header chips, course buttons) fade out at an edge only while more
lies past it. Buttons grouped in a row that wraps round the ends of each line.

### Adding and editing

What a module or an assignment holds is a list of rows under its header. The **+** buttons at
its foot add to it, the ones used less behind the **⋯** beside them:

| In | Buttons | Behind ⋯ |
|---|---|---|
| A module | File, Fun fact | Upload, PigeonFiles |
| An assignment | File, Upload, Description, Group | PigeonFiles |
| A group | File | |

The pencil on a header edits it in place: the icon, the title and the subtitle. An assignment
has two more settings, under its header, the same as an [exam's](#create-and-grade-an-exam):

- **Assessment:** what it counts as, an entry of the **Weights** in Info, or **Custom**. It fills in
  the weight, and the title and icon of a new assignment.
- **Weight (%):** shown on its header and on the course page. Left as the assessment's, it follows
  the Weights when they change; another number stays.

A new row, or a row's pencil, opens a form in the row's place. For every form:

- **Enter** or **Save** saves the whole tab. **Escape** or **Cancel** closes the form and asks
  first if something was typed.
- The handle on the left drags a row, a module or an assignment. Files can be dragged into
  another module or assignment; a group's files stay in their group.
- The folder on a header sets how it opens for students: **Expanded**, **Collapsed** or
  **Hidden** (the header turns grey). An announcement has a pin instead.
- **⋯** copies or deletes. Like dragging and hiding, a deletion waits for **Save**.
- **⋯ → Duplicate** on a module or an assignment puts a copy on top, with everything in it
  (groups too), its title selected to type the new one. Its upload boxes keep their rules but
  start without dates and files.

On the Links tab, timetables and link buttons are rows of fields to type in directly. In
Info, **Weights** has a row for each assessment: **+ Assessment** adds one, the rows drag, and
the total shows what is left of 100 %. Other keys an older course has are at the end of Info.

### Dialogs

Every dialog (the editor's, the exam page's and the timetable panel's) closes with
its ×, Escape, a click outside it or **Back**: the browser's button, a mouse's back
button, or a phone's back gesture, which closes the dialog instead of leaving the
page. A dialog with something typed in it asks before discarding it. Confirmations
answer **Cancel** the same ways. A dialog opened over another takes its size on a
computer; on a phone it reaches up to just under the other's title bar, so the
title bars of what is open read down like a tree.

### New courses

**New course** in the sidebar asks for the Course Identity, the dates and the
lecturers. Code, title, academic year, semester and programme are required. New
courses start as Active.

**Links.** A course's link is made from its code, e.g. `CE 101` → `CE_101`. One code
can be taught to two programmes as two courses, with no need for codes like
`CEN / CE 101`: the first keeps `…/#CE_101`, and the next adds its programme,
`…/#CE_101_ECE` (the programme code's last word, or the whole code if that is taken
too). The dialog shows the link before you create the course. Adding a course never
renames another, so links already shared keep working, and `…/#CE_101?ECE` opens
`CE_101_ECE` too. A second course with the same code and programme must wait until
the first is archived.

| Step | Link |
|---|---|
| CE 101 for BA CEN, then for BA ECE | `CE_101`, `CE_101_ECE` |
| Both archived in Fall 2026–2027 | `CE_101_Fall2627`, `CE_101_ECE_Fall2627` |
| Restored | `CE_101` and `CE_101_ECE` again; when an active course holds the plain link by then, the restored one adds its programme (`CE_101_CEN`), else keeps its term |

**Dates come from the same term.** Once the academic year and semester are chosen,
the dates (start, end, holiday weeks and holiday start) are filled in from that
term's other courses, archived ones included. A term can have several sets, such as
a master's course that starts later: every set is offered under **Dates**, the most
used first, and a click fills it in. A new set is remembered by simply saving a
course with it; no set ever replaces another. Dates you type yourself are kept when
the term changes. An Admin opening the Info tab of a course without dates gets the
same choices there.

**Order everywhere:** newest academic year first, then Summer → Spring → Fall,
then course number (`CE 123`, `ARCH 203`, `CE 345`). Cross-listed codes such as
`SWE / CE 101` follow, A–Z.

### Copying from another course

When a course is taught again, open the earlier offering (archived or active) and
copy its content into an active course:

- **Modules:** a module's ⋯ menu → **Copy to…** copies it with its materials and
  fun facts.
- **Projects:** the same menu in the Assignments tab copies a project with its
  description and files. Groups are not copied: they list one offering's students. Its
  assessment is kept, and has the other course's weight for it.
- **Info, Weights, Links, Announcements:** the ⋯ menu at the right of the tab's
  toolbar → **Copy to…**. A table shows each item beside the target's: **Same**,
  the value the copy replaces, or — when the target has none.

| Tab | What is copied |
|---|---|
| Info | The ticked Course Identity fields (with its programmes), dates, header icon and theme colours. Academic year and semester start unticked; the dates start ticked only for a course of the same term. |
| Weights | Every assessment's weight, replacing the target's. Done marks are not copied. |
| Links | The ticked timetables and link buttons. Timetables start unticked; a link replaces the target's link with the same label. |
| Announcements | The ticked announcements, dated when copied. One replaces the target's announcement with the same title. All start unticked. |

The dialog lists the active courses you can edit, with this course's active
offering selected when there is one. The copy is what the tab shows, including
unsaved changes.

- **Placement:** a copied module or project goes right after the item it follows
  in the original course, when the target has that item, otherwise on top.
  Copying modules one at a time, in any order, keeps their order.
- **Upload** boxes are copied as new, empty ones with the same rules.
- **Already there:** when the target has a module or project with the same
  title, icon and subtitle, a warning offers **Cancel** or **Replace**. Replace
  swaps it, with its materials (or description and files), in the same place; a
  replaced project keeps its groups.

Copying follows the [role permissions](#what-each-role-can-do): Students can copy
modules, projects and announcements; Lecturers can also copy grading, links, the
header icon and theme colours; only Admins can copy Course Identity fields and dates.

### Files

A file's form starts with **File or link**:

- **Drive:** pick a file already in your Google Drive. **My Drive** opens at its
  top level, with folders to open. **Shared with me**, **Shared drives** and
  **Recent** are the other tabs.
- **Upload:** uploads a file from your device into a folder per course in your
  Google Drive, such as `Syllabase / CE 132 Structural Analysis (Fall 2026)`.
  Anyone with the link can then view the file, so students can open it.
- **Paste** a Google Drive or OneDrive link. It fills in as you paste, or when you
  leave the field.

These fill in the View and Download links, the title when it is empty, and the
**Subtitle** when it is empty or only names a file type. Several files can be picked or
uploaded at once for a new one: each becomes a row. After you pick or upload a file, Google's
sharing screen opens, so you can check who can open it. To change that later without
uploading again, choose **Sharing** in the file's ⋯ menu. A file that was not picked or
uploaded here with your Google account, such as a pasted link, opens in Google Drive
instead; use **Share** there. The sharing screen needs third-party cookies, which Safari
blocks. **Links and buttons** in the form has the links themselves, to change them or to add
buttons of your own. Google asks for permission the first time; the site only reaches the
files you pick or upload through it.

**Subtitle** suggests file types as you type: `pdf`, `slides`, `.dwg` or
`lab rep` find PDF Document, Lecture Slides, AutoCAD Drawing and Lab Report
Template. Picking one, or typing one in full, also sets the **Icon**, unless you
chose that icon yourself. The list of types is in [js/suggest.js](js/suggest.js).

### Uploads

**Upload** adds a box to an assignment (or a module) where students hand in files. Its form has
the title, the instructions, the deadline (and whether late files are taken, marked late) and
the file types; the rest is under **More options**, with what it is set to beside it:

| Setting | Choices |
|---|---|
| File types | Any, or the ones pressed; others, such as `CSV`, are typed in **Other** |
| Files per student, Max size | 1 to 20 files, each up to 50 MB (Supabase's free limit) |
| Opens | Empty: at once |
| Re-uploads | None, up to a number, or without a limit |
| Versions kept | The latest 2 (never fewer), 3 or 5, or all. Older ones are deleted. |
| File names | As the student named it; renamed automatically; or must follow a format |

A name format mixes your own words with parts such as `{id}`, `{fullname}`, `{surname}`,
`{group}`, `{title}` and `{date}`, for example `{id}_{surname}_{title}`; the form shows an
example, with one of the course's lecturers as the student.

**For students** the card on the course page, always a row of its own, shows when it opens, when it
is due and the file types. **Submit** opens the uploading right there (**My files** once nothing
more is taken); **Open in new tab** in it opens the same on its own page, `/upload/`, which shows all
the rules. They sign in with Google, unless they [already are](#signing-in-and-out), and only an email
on the course's [class list](#students) can go on. A file can also be dropped on the card. It is
checked before it is sent, shows how far it is, and is listed with **Replace** while re-uploads are
left. On a lecturer's own website **Submit** opens `/upload/` until they are signed in there. You
can try it yourself at any time (the row's ⋯ → **Open the upload page**): your files are marked
**Test**.

**Uploads**, on the box's row, lists the class with everyone's files, to search, sort and
filter (by group, file type, late, not uploaded, to check). **Download all** makes a ZIP; tick
rows to download only those, copy their emails or delete their files. **Details** has who made
the file and the device it came from; a click there, or **Information** in the file's ⋯, shows
everything recorded with it:

- first what the file says about itself, by its kind: a document's author, who last saved it,
  dates, editing time, pages and program; a photo's camera and when it was taken; a drawing's
  id; what is in a ZIP. A photo's location is not recorded, on purpose;
- then the network (IP address, provider and approximate place), system, browser, screen, time
  zone and language of the computer or phone;
- **To check**: the same file from two students, a file made or last saved by another student,
  or one browser used for several students. These are hints, not proof.

Students are told what is recorded. Assistants can open and download the files; lecturers and
admins can also delete them.

**Storage.** The files are in Supabase Storage, which holds 1 GB in all on the free plan,
exams included; the list shows how much is used. **Delete all files** and **Delete older
versions** in its ⋯, or **Delete file** on one, free the space and keep who uploaded what and
when. **Delete and start again** also forgets a student's upload, so their re-uploads count
from none. Deleting a box or the course deletes its files too, and
[Recently deleted](#recently-deleted) can't bring them back. Uploads follow a course when it is
archived or restored.

It needs [supabase/uploads/student-uploads.sql](supabase/uploads/student-uploads.sql), run once
in the Supabase SQL editor after the [exam functions](#exam-database) (safe to run again); the
editor hides **Upload** until then. It keeps its records in the private
`upload_private` schema and the files in the private bucket `assignment-uploads`, where a
student can put only the file the database just allowed. Supabase's **Redirect URLs** must
allow `https://syllabase.al/upload/`; `https://syllabase.al/**` covers it.

### PigeonFiles

**PigeonFiles**, behind the ⋯ of the + buttons, adds a card that links to an upload page on
[PigeonFiles](https://pigeonfiles.com/) instead. Create the page there with the same file
types, max file size and expiration date, copy its **Share link**
(`https://pigeonfiles.com/u/…`) into the card, and add the file name format, the accepted file
types (empty for all files; `pdf, .docx` shows as PDF, DOCX), the max file size (a number alone
means MB) and the deadline. A link of another shape gets a warning but is kept. The course page
shows these under a **Submit** button, with the time left or **Closed**. PigeonFiles' embedded
upload box needs a paid plan, so the card links to the page instead. `pigeonUrl` in
[js/config.js](js/config.js) is where the form's **Open PigeonFiles** link goes.

### Project groups

A group's **Leader** and **Members** suggest names from the course's class list
(the [Students tab](#exams)) as you type, or as a list when the field is empty.
Students already in a group of the same project are left out. EIS's **R** or
**R EX** status, from the student's note, goes after the name, and the course page
shows it in orange. Picking a name moves on to the next empty member. Below the
members, a line says how many students are not in a group yet. The course page shows a
group once it has a member, its leader first and underlined.

### Icons and timetables

**Icons:** click an icon in a form (a module, file, link, announcement or the header icon)
to choose another: the usual ones are listed, and the search finds any of Font Awesome's free
icons by name. A Font Awesome class such as `fa-solid fa-circle-user`, or the
`<i class="fa-solid fa-circle-user"></i>` tag it copies, can be pasted there too. A link's icon
also sets its colour. The timetable panel has a field for the class instead. New modules
start with `fa-solid fa-folder`.

**Timetables** on the Links tab have the timetable panel's two buttons:

- **Preview** shows the timetable below its row, from the IDs typed there, as the
  course page shows it. Changing an ID reloads it.
- **Hide** keeps the timetable but leaves it off the course page. Save the tab to
  apply either change.

## Lecturer websites

There are two parts: upload the public page, then approve its sign-in address.
The lecturer needs access to upload a file to their website; they do not need
GitHub or a separate Supabase project.

### 1. Download and upload

1. In Settings, save the Lecturer or Admin account and its course assignments.
2. Select that account and choose **Download index.html**. Lecturers can
   download their own file too; Admins can download anyone's, including their own.
3. Upload it as `index.html` to the desired website folder.
4. Open that folder's address. It should show the lecturer's assigned courses.

> **Downloaded files always load from `https://syllabase.al/`**, wherever the
> download was made. The address is `DOWNLOAD_APP_URL` at the top of
> [js/sites.js](js/sites.js); change it only if the app moves.

**Example:** uploading to the `academic` folder on `example.com` gives:

| Page | Address |
|---|---|
| Public courses | `https://example.com/academic/` |
| Manage / Sign In | `https://example.com/academic/?manage` |

The host must serve the file as a web page. The public page works without
registering its address. The upload creates no `/academic/manage/` folder;
the Sign In button opens `?manage` on the same website.

### 2. Allow sign-in

Each new website is registered in two places. Use the HTTPS address the browser
actually ends up on, and add the `www` version separately if visitors use it.

| Where | What to add | Needed for |
|---|---|---|
| **Supabase** → Authentication → URL Configuration → Redirect URLs | The full manage address, including the folder and `?manage` | Sign-in (required) |
| **Google Cloud Console** → APIs & Services → Credentials → the existing OAuth client → Authorised JavaScript origins | The origin only, with no folder or path | The Drive picker and uploads to Drive (optional) |

For the example above, the entries are:

```text
Supabase:      https://example.com/academic/?manage
               https://www.example.com/academic/?manage
Google Cloud:  https://example.com
               https://www.example.com
```

Add exact addresses, without broad wildcards, and keep the project's existing
**Site URL**. An unapproved return address may send the person to the Site URL instead.

**Without the Google Cloud origin**, the Sign In button and pasted Drive links
still work, but the Drive picker cannot open. Uploads to Drive also need the
**Google Drive API** turned on once in the same Google Cloud project (APIs &
Services → Library), for all websites. A change here can take a few minutes, up
to some hours, to count. `https://syllabase.al` must be there for Google's prompt.

**Google sign-in stays in Supabase.** It uses the existing Google provider and
its OAuth client, also for Google's prompt; there is no new Google client to create for each lecturer.
Do not delete that client or change its Supabase callback under **Authorised
redirect URIs**: Supabase sign-in depends on both. Anyone signing in gets their
own account's permissions, regardless of whose website they visit.

**Website approval controls sign-in returns.** It cannot prevent copying the
public file, and removing an approved address does not revoke existing sessions.
Register only websites you trust, in both places: their pages sign visitors in to
Syllabase, each with their own permissions. Remove account or course access in Settings
when needed.

### Several lecturers on one domain

Lecturers can share one domain, each in their own folder, such as
`https://example.com/lecturer-a/` and `https://example.com/lecturer-b/`.
If you control the whole domain, register it once:

```text
Supabase:      https://example.com/**
Google Cloud:  https://example.com
```

After that, a new lecturer on that domain only needs their file uploaded to a
new folder; no Supabase or Google Cloud change is needed.

- The footer **Home** link goes to the domain root. On the Syllabase domain
  itself that is the homepage course list. On `?manage`, the footer's **Back**
  arrow returns to the lecturer's course page; it is left out when that page is
  the domain root too (a file at `https://example.com/`), where Home already goes.
- The pages share one browser origin, and so one sign-in (see
  [Signing in and out](#signing-in-and-out)).

### Lecturer folders on syllabase.al

Name the folder after the lecturer's email handle, such as `bplaku/` for
`bplaku@epoka.edu.al`, and upload their downloaded `index.html` into it. The
homepage then lists their courses, with no other step.
For their **Sign in** (`/bplaku/?manage`), register `https://syllabase.al/**`
once, as in [Several lecturers on one domain](#several-lecturers-on-one-domain).

- Courses are listed by term. Visitors can search (by code, name, lecturer, programme, semester or
  year), switch between **Current**, **Past** and **All** (and **My courses**, once a
  student is signed in), and pick a lecturer, programme or term.
  <kbd>/</kbd> jumps to the search, and <kbd>Enter</kbd> opens the course when
  the search leaves exactly one.
- Each course opens on its lecturer's page, such as `/bplaku/#CE_121`. A row
  shows its lecturers' photos and names; a course with several lecturers links
  each of them, showing up to three names and then "+N more".
- **The homepage** (`https://syllabase.al/`) is a sign-in card like Stando's: **Sign in**, and
  at its foot **Courses**, **Timetable** and **Exams** (Syllatest). **Courses** opens and
  folds the list of courses under the card, open on a first
  visit. Each browser remembers whether it was left open and the last choice of
  tab, lecturer, programme and term; search text is not kept.
- **`?manage`**, on the homepage or a lecturer's website, is the same card, the list
  folded on a first visit and then as it was left. A lecturer's `?manage` starts on
  that lecturer's courses. Filters chosen on `?manage` are not saved, so the homepage
  keeps its own. Syllatest's and the timetable's sign-in for lecturers is the card with
  **Sign in** alone.
- Every lecturer of a course is named; a name links to that lecturer's page once
  their folder holds their own file (folders named differently are not found).
  A course opens on one of those pages, so a course none of whose lecturers has a
  page is left out.
- Its data comes from the public `teaching_directory` database function: each
  lecturer's name, photo, email handle (the part before `@`) and course card
  details, including the course colour.
- Do not name a folder after one of the app's own: `courses`, `timetable`,
  `exam`, `css`, `js`, `favicon`, `supabase` or `miscellaneous`.
- Mistyped addresses reach [404.html](404.html). It sends a lecturer's address
  typed with capitals or with a course after it (`/BPlaku`, `/bplaku/CE_121`) to
  the folder, opening that course; anything else gets links to the course list
  and the timetable.

### After upload

The file loads the current application and course data. It contains a public
lecturer ID, not a password. Link previews show its title ("Syllabase"), a fixed
one-line description and, in apps that show one, Syllabase's icon;
nothing in the file needs updating when a name or icon changes.

The initial theme styles and the icon's links live in the downloaded HTML itself.
To update those in an existing upload, download and replace its `index.html` once.
A comment shows where to put the website's own icon instead; the loader keeps it.

**The cat companion** is off on lecturer websites unless their file asks for it.
To show it, add `data-teaching-cat` to the `embed.js` script tag in the uploaded
`index.html`:

```html
<script defer src="https://syllabase.al/embed.js"
  data-teaching-lecturer="…" data-teaching-cat></script>
```

The cat then follows `catCompanion` in [js/config.js](js/config.js), as on
`syllabase.al`. It is the pixel cat, as on `syllabase.al`;
`data-teaching-cat="vector"` shows the vector one instead (as `egoga/` does). It never appears on `?manage`. Downloaded files leave the
attribute out, and a page without it never shows the cat, even briefly.

The cat itself (its drawing, bubble and behaviour) is shared with the other
websites and has one copy, `https://bredliplaku.com/js/cat-companion.js`, in the
bredliplaku.github.io repository; change it there. What it says during
exams is in [exam/js/cat.js](exam/js/cat.js).

What it says on the course pages is in [js/cat-lines.js](js/cat-lines.js), and follows
the open course by itself: general lines, lines filled in with the course's title and
modules, and lines about its subject, found by the letters of the course's code (`MTH`
for MTH 101). Every programme has its subject there, and so do mathematics, physics,
chemistry, English and foreign languages. A new course needs nothing; a new subject is
one more entry in `subjects`, and until then its courses have the other two kinds.

**The holidays** come from `https://bredliplaku.com/js/holidays.js`, shared like
the cat. Which ones there are, their days and what each does are in that file; nothing
here names one. The course, admin, upload and timetable pages load it. Syllatest never does, for students
or lecturers ([js/manage-loader.js](js/manage-loader.js) leaves it out): it looks the
same all year. On a lecturer's page they follow that lecturer's **Holiday decorations** in
Settings: [embed.js](embed.js) leaves out the scripts marked `data-teaching-holiday` when it
is off (nothing in the uploaded file decides it). The editor follows the person signed in.
The pages everyone shares (the homepage, `/courses/`, the timetable, `/upload/`) always have
them. Lights stand on elements marked `data-holiday-decor` (the course header, the sign-in
cards).

Icons are Font Awesome Free's font, from cdnjs, the same file on every page. To move to a new
version, change its address in every HTML file that has it. The course page and the timetable
only apply it once their scripts run (`data-icons`), so they never wait for it.

| Change | What happens |
|---|---|
| Edit course content or update the application | The website picks up the changes; no new upload is needed. |
| Assign or remove a course | The lecturer's course list changes. |
| Change a Google name | The name updates when the account data refreshes. |
| Download the file again | Earlier copies remain valid. |
| Change the role to Student or remove the account | That public course page becomes unavailable. |
| Restore the Lecturer or Admin role | The same file works again, using the same website ID. |

Course pages are public. Removing an assignment removes it from that lecturer's
website; it does not make the course private wherever it is otherwise listed.

## Exams

Lecturers prepare exams in the editor, on each course's **Exams** and
**Students** tabs. Students take exams and see their results at
[`/exam/`](https://syllabase.al/exam/). An active course's page lists its exams
(date, duration and hall) until they end, with a **Go to exam** link while an exam with questions is open (one without just says Now).

### Students

1. Copy the class list from EIS (or the whole page, Ctrl+A) and paste it. Each
   student needs a name and an email; the student ID no. and programme are read when
   there. The preview shows new and updated students and any rows it could not
   read. A status after a name (`R EX`, `Termination: 13 Jun 2026`) is kept as a
   note. Attendance is not kept.
2. For midterm and final exams, paste the exam's grade list from EIS (or the whole
   page). Only the exam codes are kept, in EIS's order; they are never linked to
   students. Saving replaces the list, so paste each semester's new codes. Exam codes
   belong to one course and semester: EIS reshuffles them, so the same code in
   another course or semester is someone else's.
3. Choose **Save** (or Ctrl/Cmd+S).

Pasting again finds students already on the list by email (else by student ID no.),
so their exams and grades stay with them. The preview shows what would change
(**Replace**), and Save asks before replacing their details. Everyone else is kept
unless you tick **Remove the students not in this paste**.

**One student ID no. and email per person.** A student keeps the same student ID no. and
email in every course, archived ones included. The preview checks a paste against
the other courses:

| Pasted row | Result |
|---|---|
| Student ID No. that has another email in another course | Marked in red; Save is refused until you correct it (here or in the other course). |
| Email that has another student ID no. in another course | Marked in red; Save is refused until you correct it (here or in the other course). |
| Email without a student ID no. | Takes the student ID no. that another course has for that email. |
| Same student ID no. and email, different name | Saved, with a note: each course keeps its own spelling. |
| Same name, different student ID no. and email | Two different people. |

The same check applies when you edit a student. If a student's email really
changes, edit it in the other courses too.

The student list comes last on the tab, 10 students a page, with a search box
that looks through every page. Teaching assistants can search it and page
through it too.

Click a row to select it; Ctrl/Cmd+click and Shift+click select several, and
Ctrl/Cmd+A all of them once one is selected (on a phone, use the checkboxes).
**Select all**, Ctrl/Cmd+A and Shift+click ranges take every student the search
finds, on every page.
**Edit** changes one student, or the programme of several at once (**Programme** lists
the site's study programmes and **Group** the course's groups, narrowed as you type; anything
else typed is kept); **Delete**
(or the Delete key) removes them. Each row and each exam code also has its own
edit button. A student's **Exam Code** column is only a note for finding someone:
it does not sign them in or link their results. These changes save at once.

### Create and grade an exam

**New exam** and an exam's settings (**⋯ → Settings** in the list, or the gear beside its name)
are a page of the tab, edited as an assignment is: the title in the header, the rest under it.
The **Assessment** is an entry of the **Weights** in Info (Quiz 1, Midterm 1, Final…), which
fills in the title, type and weight, or **Custom** to fill them in yourself; then the base (100 by
default), date, time, duration (with when it ends under it) and hall. **Sign-in** is **Student ID No.** by
default; midterm, final, resit and additional exams default to **Exam Code (anonymous)**.
Both sign in with the exam password, so they need one once the exam has questions (a
card without one says so, with a link to set it); with **Google account** it is
optional. Five switches close it: **Shuffle questions**, **Lock on leaving** (below),
**Clipboard check**, **Published** and **Grades released**. **Save** opens a new exam's questions,
and from an exam's settings goes back to where they were opened. An exam without questions (held on
paper) is only listed.

| Switch | Off | On |
|---|---|---|
| **Published** | A draft only lecturers see. | Students see it on their dashboard and the course page, and can start it when it opens. |
| **Grades released** | Grades stay hidden while you grade. | Students see their grade, answers, comments and feedback. |

With an assessment chosen, turning on **Grades released** marks that
entry **Done** in the Weights and locks it there (its Done and remove
controls): set the exam's Assessment to **Custom** to change it. When the Weights
renumber entries (removing Quiz 1 makes Quiz 2 the new Quiz 1), exams and assignments
follow their entry; one whose entry was removed becomes Custom.

While students take it, the exam page always shows their name and student ID no. (the exam
code on anonymous exams) large and faint down the left side of the screen, over the
questions: readable from the back of the room, and on any photo of the screen.
Leaving the page means clicking outside the window, another tab or another program:

| Lock on leaving | What students see |
|---|---|
| **On** (default) | When they come back, the screen turns red and the exam stays locked for the seconds beside the switch (15 by default, the same each time), while the timer keeps running. |
| **Off** (recorded only) | Nothing: for exams that need other programs, such as AutoCAD or an IDE. |

Either way, each time a student leaves is recorded with their submission, and the
start dialog tells them the rule. Picking a file for a file question doesn't count
(unless the file chooser stays open over 3 minutes). A reload or a closed page is
recorded, with a countdown only after more than 5 seconds; a countdown that was
running carries on after a reload, where it was. The questions editor warns when an
exam with file or code questions has the countdown on. This deters and records; it
can't see a phone.

**Where they went.** No web page is told which program or website a student switched
to. Under each time away, the record lists what the exam page saw around it: the
question on screen; keys pressed just before (Alt: Alt+Tab; Ctrl: a browser shortcut
such as a new tab; the Windows key); where the mouse went out of the window (the
browser's tabs at the top, the taskbar at the bottom, another window or screen at a side),
or that it stayed on the exam (a key, a pop-up or a notification took the focus); how
much of the screen the browser covered; whether the window was moved or resized while
away; then, on coming back, new text in the clipboard, the first answer given and how
soon, and a paste. The record also says when the computer has a second screen.

### Questions

The Exams tab lists the exams in aligned rows, all the same height: a status tag (Draft,
Scheduled, Open, Closed; whether the grades are out has its own column), the name over its weight, number of questions and sign-in
(the type too when the name doesn't say it), the date over the place (with Today, Tomorrow or
In 3 days while it is close, when it ends while it is open, and the group when only one sits
it; in turns, each group's time beside the date), how many submitted over how many are left to
grade, the **Published** and **Grades released** switches, then one action that follows the
exam: **Questions** (or **Add questions**) before it takes place, **Grades** from then on
(filled, with how many are left, while any are). Each line stays on one line: what doesn't fit
ends in "…" and shows in full on hover. Something to fix first (no exam password yet, a group
that no longer exists) takes the place of the line under the name, with its link. A click
anywhere else on the row does the same as the action; ⋯ has
Questions, Grades, Statistics, Settings, Preview, the exam paper, Duplicate and Delete. Inside an exam, the switch beside **All exams** goes between its
**Questions**, its **Grades** and its **Statistics** (below); the questions' bar has **Add question**, ⋯ (Preview,
Settings, Select, Fold all, points, Import, Export, the exam paper) and **Save**. Add a
question with **Add question**, one type at a time:

| Type | Students answer with | Autograding |
|---|---|---|
| **Multiple choice** | One of the options (a new question starts with four); with **Add “Other”**, also their own answer, written in | Right when the chosen option is ticked as correct; an answer under Other by hand |
| **Short answer** | A line of text; **Symbols** under it opens maths characters (°, ±, √, π…) as keys | Right when it matches an accepted answer (capitals and spaces ignored); none listed means by hand |
| **Numeric** | A number, with the unit beside it; **Symbols** opens −, a/b and ×10ⁿ | Right when within the tolerance (± 0 by default) |
| **Long answer** | A text box, optionally with starting text, with **Symbols** too (as do blanks) | By hand |
| **Code** | A code editor, optionally with starter code | By hand |
| **File upload** | A file of the allowed types (e.g. `.dwg`), up to 50 MB, uploaded as soon as it is chosen | By hand |
| **Information** | Nothing: instructions or a heading, in its own formatting | Not graded |

**Formatting.** The toolbar above a question's text sets bold (Ctrl+B), italic
(Ctrl+I), underline (Ctrl+U), superscript (m²), subscript (H₂O), code, bulleted and
numbered lists, and inserts symbols (Ω, μ, π, ±, °, ≤…). It writes marks into the text
(`**bold**`, `*italic*`, `__underline__`, `m^2^`, `H~2~O`, `` `code` ``, lines starting
`- ` or `1. `), which can also be typed; **Shows as** under the text shows the result.
The toolbar works on the field last written in: the question, an option or the model
answer, and each shows its own **Shows as** while it has marks.

**Maths and chemistry.** **Math** in the toolbar inserts ready-made formulas: fractions,
roots, matrices, determinants, systems of equations, vectors, integrals, sums, limits,
chemical formulas, reactions and ions. They are LaTeX between `$` signs, which can also
be typed: `$x^2$` in the line, `$$…$$` set apart (`$$\begin{bmatrix} 1 & 2 \\ 3 & 4
\end{bmatrix}$$`, `$$\begin{cases} 2x + y = 5 \\ x - y = 1 \end{cases}$$`), and
`$\ce{2H2 + O2 -> 2H2O}$` for chemistry (`\$` is a dollar sign; `$5 and $10` stays text).
KaTeX with mhchem (from cdnjs) draws them in the editor, on the exam page and when
grading; it loads with the first formula, and until then the LaTeX shows as written.
PDFs write them as plain characters (x², √(x), H₂SO₄, a matrix as [ 1 2; 3 4 ]).

**Images.** Any question can show images below its text (a drawing to reproduce, a
figure): **Image** in the toolbar, paste a screenshot (Ctrl+V) in the text, or drop an
image on the question. They are scaled down (2000 px at most) and kept in the database
beside the questions, not on Drive: students get them only with the exam, once it
has started, with no link to pass on, and nothing is saved on their device. A
click shows an image at the size of the screen. Duplicated exams keep their images.
**One size for each shape.** Figures are sized by their shape, the same on every question,
so none looks much bigger or smaller than another:

| Figure | On the exam page (a question is about 810 px wide) | On the exam paper |
|---|---|---|
| Wide (1.6 times as wide as tall, or more) | Across the question, up to 460 px tall | Across the page |
| Any other (tall, square) | In a column of 44% of the question (about 356 px), up to 520 px tall, with the options or the answer box **beside it** | 80 mm wide |
| Several on one question | Side by side, frames of one height | One under another |

Beside a figure go multiple-choice options, a short or long answer, a number and a file
upload (code keeps the full width), and they start at the same place on every such
question. Questions that show the same figure are grouped under it, the figure shown once;
a figure that isn't wide stays in sight on the left while its questions go by on the right.
On phones everything stacks. Small figures grow, to twice their size at most: for a sharp
figure, make it 1600 to 2000 px wide. In the editor a question's figures come under its
answer, small, with where students will see them (*across the question*, *beside the
answer*); the button on a figure shows them at the size students see, and back.
**Fill the width** (beside *Figures* on a question) puts every figure of that question
across the full width instead, one under another, whatever its shape, with the answer
under them. (Sizes chosen before, S, M or L, no longer apply; full width does.)

**Information stays where it is.** Each information item starts a part of the exam: the
questions under it, up to the next one, stay under it, and **Shuffle questions** mixes them
only among themselves (a second information item simply starts a second part). Its head in
the editor says which questions it comes before (*Before questions 6–8*).

Drag the handle (or use the arrows) to reorder; duplicate, delete and collapse
cards from their header. Each card opens and folds on its own (the others stay as they
are), and the page keeps the card you opened in view; a folded card's buttons show when
the pointer is over it. In options, Enter adds the next one, and pasting several
lines adds one option per line. An optional **Explanation** is shown to students
with their grade. **Preview** (also on the exam's card) opens the real exam page in
a new tab, with the questions as they are in the editor: the timer, uploads (checked,
not uploaded), the watermark and the leaving rule, any time, without publishing or
opening the exam. Each preview (and each **Try again**) is another student: their own
order of the questions and options, and their own draw from the pool. Nothing is saved or sent, and it
ends with what would have been submitted; keep the editor's tab open while trying.
**Save** (or Ctrl/Cmd+S) checks each question and stores them; leaving
with unsaved changes asks first. Once students have submitted, don't reorder or
remove questions: answers are matched by position.

**Import and export.** **Export** (an exam's questions, or the pool's) downloads one ZIP:
`questions.json` and the figures as `fig-1.png`, `fig-2.png`… (a figure used twice is one
file), which questions name in `"images"` and options in `"option_images"`; the pool's keeps
its modules and links. **Import** takes such a ZIP as it is, in another course or year (each
figure is stored once), a `.json` file (older exports, with the images inside, still work),
pasted JSON, or another exam of the course, adding to or replacing the current questions after a preview. For another professor's exam,
**Copy instructions** in Import copies a description of the format: give it to an AI with
the exam (PDF, Word or text). It returns one ZIP, `questions.zip`: `questions.json`, and the
figures as `fig-1.png`, `fig-2.png`… (taken from the material, or drawn in its style where an
exercise needs one), which questions list in `"images"` and options in `"option_images"`,
and whose text says **[See Fig. N]**. **Choose a file** takes that ZIP as it is (or a figures
ZIP with the JSON pasted); a figure the ZIP lacks is named in the preview. The pool's
instructions ask for questions only: what the AI leaves out it writes in `left-out.txt`, and
the preview shows it (and any information item) with **Copy**, to put where it belongs by
hand. The format:

```json
{
  "format": "syllabase-questions",
  "version": 1,
  "questions": [
    { "type": "multiple_choice", "points": 2, "question": "…", "options": ["…", "…"], "correct": ["…"], "other": true, "explanation": "…" },
    { "type": "multiple_choice", "points": 1, "question": "…", "options": ["…", "…"], "correct": ["…"], "option_images": ["data:image/png;base64,…", null] },
    { "type": "short_answer", "points": 1, "question": "…", "accepted": ["…"] },
    { "type": "numeric", "points": 3, "question": "…", "answer": 12.5, "tolerance": 0.1, "unit": "MPa" },
    { "type": "long_answer", "points": 5, "question": "…", "starting_text": "", "model_answer": "…" },
    { "type": "code", "points": 4, "question": "…", "language": "python", "starter_code": "…" },
    { "type": "file", "points": 5, "question": "…", "allowed_types": [".pdf"], "max_size_mb": 10 },
    { "type": "text", "question": "Instructions or a heading" },
    { "type": "short_answer", "module": "Torsion", "link": "A", "question": "…" },
    { "type": "short_answer", "module": "Torsion", "link": "A", "question": "…" }
  ]
}
```

Import is lenient: it also understands `choices`, `marks`, `answer`, `prompt`,
option letters (`"correct": "B"`), option numbers (`"answer": 2` for the second),
true/false questions and JSON wrapped in other text. `"other": true` adds Other to a
multiple-choice question; `"option_images"` gives the options their images, in their
order (`null` for none); `"model_answer"` is a long answer's model answer, which Autograde
compares with. A question's own images are in `"images"`, its size in `"image_size"`.
Questions it cannot read are listed and left out.

### Question pools

**Question pool** (on the Exams tab, beside **New exam**) holds the course's questions
for every semester it is taught: archived offerings (`CE_121_Fall2526`) share the pool of
`CE_121`. It has a section per module, in the Modules tab's order (then modules the
pool names from other semesters, then questions without one), each with its own
**Add question**. Pool questions have no points, and move to another module by
dragging or with their **Module** field. **Add module**, under the last module, adds a
module of the pool's own by name (kept once a question is in it). A module that is not
one of the course's (added here, or named by an import or another semester) is tagged
**Custom**: questions belong to a module by its name, so once the Modules tab has a
module of exactly that name, they are under it and the tag goes. **Import** fills the pool from a file, pasted
questions or the course's exams (into the module chosen, or the one the file names);
**Export** keeps the modules and links. Pool questions have no numbers: their order
means nothing.

**A long pool.** A module folds and opens from its heading (this browser remembers
which, per course; a pool of more than 20 questions starts folded). Each module shows
15 questions a page, with its pages under it; a linked set is never split between
pages. Every question stays on the page, out of sight, so dragging to another module
(a folded module opens a strip to drop in), linking across pages and modules, and
saving work as before. **Search the pool** shows the questions whose text, options or
answers match, in every module. Beside it, the filters show **With figures**, **Linked** or
**To fix** questions (each with its count), and the type list one type of question; they
combine with the search, and **Show all** clears them. The pool's questions have no move
arrows: their order means nothing.

**Linked questions.** A question's link button, then another's, links the two (and
their sets): a student gets one of them at most. Use it for questions that are alike,
or that give each other away. Linked questions stay together in their module, under a
line that says so. **Unlink it** takes a question out of its set. In a file, linked
questions share a `"link"` name (`"link": "A"`); importing into the pool makes each
name a new link, so it never joins the pool's own.

**In an exam**, **Add question › From the pool** adds a pool item: *draw 5
questions, 2 points each*, from the modules and types ticked (none ticked: all). To leave
one chapter out, tick all the others: the item then reads *from all modules except Shear*
(a module added to the pool later is not drawn until it is ticked too). One line
under them says whether it works (how many questions fit, and that each student gets 5 of
them at random) or what to change. Folded under it, **See one student's questions** shows a
draw (**‹ ›** another student's), and **Leave some questions out** lists every question that
fits, to untick those this exam should not draw: Shift-click ticks or unticks every line
from the last one clicked, Ctrl-click (Cmd on a Mac) anywhere on a line ticks or unticks
it, and **Draw all** / **Leave all out** do the whole list. Links are made in the question pool. Pool items and the exam's own
questions mix in any order. Each student draws their own questions when they start
(kept with their attempt, so a reload or another device gets the same), never the same
question twice in an exam, and never two of a linked set. **Every student gets exactly the
number of questions asked for.** The pool items with the least to spare draw first, and
when an item is still short (another item over the same modules, or a linked set, took
what it needed), questions move between the items until each has its count. An exam whose
pool items ask for more than the pool can give, together, says so on the item and can't
be saved. While the exam runs, a fix
to a pool question reaches the students who drew it; a question removed from the pool
is replaced. A submission keeps the questions as the student had them, whatever later
happens to the pool: its grading page, autograde, reports and the ZIP use them, each
drawn question marked with its module. A grade entered without a submission is graded
as a whole. The exam paper prints one student's draw of each pool item: its **Variant**
picks which.

Students can start an exam from its start time until the end of its duration.
Answers sent up to 10 minutes after the end are accepted and marked late. When
time runs out, the exam is sent automatically with the answers given.

**Starting registers the student.** Once a student has opened an exam, it is theirs:
when it is over, it is submitted whether they are on the page or not (the page closed,
the computer off, gone to another room), with the answers the server last had (the page
sends them as the student answers, and every 30 seconds), dated at the end and marked
**Not on the page**. A student who opened it early, in another room, has it submitted then,
and cannot start it again with their group: hand it back (below). Changing an exam's time
after it ended (for the next group) first submits what was started at the old time. If the
device kept newer answers while offline, it sends them within a day and they take that
submission's place, unless it is graded.

**Handing back.** A submission's ⋯ has **Hand back to the student** (they carry on with
their answers while the exam is open) and **Hand back a new paper**, which asks first: the
submission, its answers and grade are deleted, and the student starts again with new
questions from the pool and the questions and options in a new order. Either way, extend
the exam's time if it has ended. Students are
reminded as the timer turns orange and as it turns red if any question has no answer.

**Taking it.** Each question reads as on the paper: a head with QUESTION and its number
and the points, then its text at the full width (justified), then the answer. True or false
statements together are a line each, True in green and False in red once chosen. Up to four
short options sit in two equal columns; more, or longer ones, one to a row.
A chosen option shows only by its radio button, and True or False by the word's colour, with
no filled background that could be seen from the next seat. The top bar has the
exam's name, the timer with the count of answered questions and **Next question** in its
middle (to the next question without an answer, then to Submit), and Sign out. Without a
connection (also on a network with no internet behind it) a **No connection** pill shows
at the top right; the answers stay on the computer and go once it is back. By the share of the exam left, the timer and the page turn yellow at 30%, orange
at 15% and red at 7%, the timer pulsing: a 10-minute quiz turns orange at 1.5 minutes,
a 2-hour exam at 18. It runs on the server's clock, not the computer's: a computer set to
the wrong time or time zone shows the right time left, never more than the exam's length.
A question counts as answered as soon as it has an answer (an option chosen, something
typed, a file uploaded): its head turns green with a check, and its answer fades a little,
still clear to the student but harder to read from the next seat (writing in it, or the
mouse over it, shows it fully). A second click on the chosen option, or on True or False,
clears it; an uploaded file has **Remove** (the file stays with the uploads, marked to you
as removed). With Other, writing in its box chooses it. Every answer given is sent.
As on paper, students can **cross out** the options they rule out: the button at an
option's end (it shows when the mouse is over it), a right-click, or a long press on a
phone strikes it through; again brings it back. It is not an answer and is never sent:
crossing out the chosen option clears it, choosing a crossed-out one brings it back, and a
reload keeps them. A long answer counts its words under the box. Above **Submit**, the
numbers of the questions still without an answer go to each one. Questions
that show the same figure stay together, under it (shuffled or not), as true or false and
multiple-choice questions in a row do. **Submit exam** with questions left without an
answer names them, with **Submit anyway** or **Go to it**. Leaving the page
shows the seconds left in large red figures on the red screen, in a ring that empties as they
run out, with how many times the student has left and a no-entry cursor; coming back plays an
alarm (`miscellaneous/failure.mp3`), amplified as loud as the page can make it. Browsers let a
page play sound only after a click or a key on it (Start is one), so after a reload the next
press enables it again; no permission is asked for. The
course pages' cat keeps the student company.

**A reload, a reboot, a lost connection.** The exam is saved on the computer as the
student works, so a reload (or the computer starting again) comes back to the same
answers, countdown and place on the page. A submitted exam is not
opened again, nor one that no longer takes answers. Back after the end (within
those 10 minutes), the saved answers are sent, as at the deadline, without opening
the exam. Without a connection, a submission waits on the computer and goes as soon
as it is back.

Open **Grades** to grade. While the exam is open (and 15 minutes after), the list
refreshes itself every 30 seconds. **Autograde** marks the multiple-choice, short-answer
(with accepted answers) and numeric questions; enter points and comments for the rest. A submission
counts as graded once every question has points. Closing the grading page with
points or comments not saved asks first. **Save and next** (Ctrl+Enter) opens the next
student at once.

The page's head has the student and, between ‹ and ›, their place in the list (3 of 49),
which opens the list to go to anyone. Each question's head has a slider for its points
and the points typed beside it, each following the other: the slider moves freely and
snaps to none, a quarter, half, three quarters and all of the points (← and → step
through those, with Shift in small steps). The question takes the colour of its share of
the points: red at none, orange at half, green at all, and every shade between (48 of 50
is nearly green), grey before any; a ring beside its number fills to the share, with ✓ at
all and ✗ at none. The student's answer stands beside the correct one, and only whether
they match is red or green (a student's True or False is a plain word). The floating bar
has the student's name once the head is scrolled away, the total and Save, and under them
one row: the filters (**All**, **To check**, **No answer**, **Incorrect**, and **Not
graded** while some are) and a number for each question in its colour (the one on screen
outlined). A filter hides the
rest; a question graded meanwhile stays, faded, until the filter is chosen again, and the
filter stays on for the next student. **Next** (Alt+↓, or Enter in a question's points)
and ↑ (Alt+↑) go to the next and previous question to check, its points ready to type.
Each row has one button, the same size in every row: **Grade** (filled:
work to do), **Review** (graded), **Enter grade** (dashed: no submission, once the exam
has closed) or **Feedback** (an exam held on paper).

**Statistics** (the third part of the switch, or ⋯ on the list) shows how the exam went:
how many submitted and are graded, the average, median, highest and lowest grade, the
grades in ten bands of the base, then each question in the exam's order with its average
points, how many got full points and how many left it without an answer. Multiple choice
and true or false show how many chose each option (the correct ones in green); short and
numeric answers show their five commonest answers (the accepted ones marked). It points
out what is worth a second look, often a slip in the key: a wrong option chosen more than
the right one, a common answer the key does not accept, a question nearly everyone lost
points on. What students answered counts before grading; the grades only once graded. A
pool question has its own row, with how many drew it. **Average** and **No answer** sort
the questions (hardest first).

Exports work at any time, graded or not. The papers are in **Merriweather**, as the
university's exam form (EU-FRM-010-002) sets it: Black for headings and what is written in,
Regular for the rest, Light for each page's head and foot, loaded once from the font CDN.
Question text with letters Merriweather lacks (σ, τ, θ…) is in **Times New Roman** instead:
in Chrome and Edge the computer's own (the first export asks once to "use fonts installed on
your computer": allow it), else the standard Times, or Tinos, a font made to match Times New
Roman letter for letter. The grades list is in Times New Roman, as the university's own.

| Export | What it has |
|---|---|
| **Grades for EIS** | Names (exam codes for anonymous exams) and grades on the exam's base, to two decimals as EIS takes them (72.35, 72.4 or 72), in the order of the pasted list. **Copy names and grades** copies them under the headings Name and Total, **Copy grades** under Total. Partly graded submissions count the points given so far (marked); no grade yet is blank. |
| **Export › Exam paper** | The blank paper in the exam form (below), with every alternative of a pool question; also from the exam's ⋯ and the questions' ⋯. |
| **Export › Exam answer key** | The same paper with the answers circled, underlined and written in blue, and the notes. |
| **Export › Submitted exams** | Each student's paper as handed in, not graded: no points, comments or correct answers. An uploaded file shows as a picture of it (an image, a PDF's pages, a drawing's preview) or its text. One PDF, or a PDF each in a ZIP. |
| **Export › Graded exams** | The same, graded: the grade and feedback on the cover, each question's points and comment, the correct answer and the notes. The grading page's ⋯ has the same for one student: **Open PDF** and **Download PDF**. |
| **Export › Grades list** | The grades list to sign, as the university's: the facts (faculty, department, semester, course, lecturers, exam and weight, date and time, hall, class average), then everyone on the list (the exam codes, or by name the students' names) with the points and the value of the weight, "-" for none; each lecturer's name to sign under. |
| **Export › Submitted files** | The files students uploaded, a folder each (the name, or the exam code), each named by its question ("Q3 plan.dwg"). Greyed out when none were uploaded. |

Exported files are named with the course code in capitals and the rest in Title Case:
"CE 213 Midterm Exam Graded Exams.pdf".

**The exam paper** follows the form EU-FRM-010-002 to its measures (A4, 12.7 mm margins): a
cover with the logo (miscellaneous/epoka_logo_vertical.png), the faculty and department, the course
and the exam; under STUDENT'S EXAM CODE its boxes (anonymous exams), or under STUDENT'S NAME
SURNAME a line to write it on; the date, time, hall and lecturer (EXAM HALLS, LECTURERS, TIMES
when there are several); engraved rules; the exam rules and Good luck. Then the questions,
each page headed with the logo and the page header (the faculty, department and course),
with the form's code and the page number at its foot. True or false and multiple-choice
questions in a row make one question in parts (I, II…), with TRUE | FALSE to circle and the
options in columns; questions on one figure print it once; marks show as a percentage (/20%)
or as points. A pool question prints each question it can draw, as Alternative A, B…; in
turns, Everyone's paper has each group's under its name, a group's paper only its own.
**Written questions** (all but true or false and multiple choice, alternatives too) each start
a page of their own, the rest of it for the working, with a note before them; or get space
below each (large, medium) or none. Images are printed. Other prints as the last option with a
line to write on.

The dialog has three tabs: **Paper** (or **Exams**), **Cover** and **Header and footer**. The
first has the choices, a row each, every switch the same: for the paper, **Print** (Exam paper
or Answer key), **Group** (in turns), **Marks** (Percentage or Points) and **Answer space** (Own
page, Large, Medium or None); for submitted and graded exams, **File** (One PDF, or A PDF each
in a ZIP) and, only when questions were changed in the pool after the exam, **Pool questions**
(As taken, or As now: printed as changed; the students' papers keep the originals). A
question counts as changed when the pool was saved after the exam began and what it prints
differs (spacing aside). Hover a choice for what it does. **Open** shows a single PDF in a
new tab, to look at or print (the browser's viewer can save it too); **Download** saves it,
or the ZIP. The last two tabs show the cover and a later page as they print; a click on a line
changes it there (faculty, department, course, exam, date, time, exam hall, lecturer, rules;
the page header, which follows the faculty, department and course until it is typed in; the
form code). The labels follow what is typed (EXAM HALLS for a list; an empty one is left off).
All is kept in the browser: the faculty, department, header, rules and form code for the
course, the course and lecturers when changed, the cover's for the exam (in turns, for each
group). Submitted and graded exams use
the same form, each cover with the student written in: the answers in blue, the right ones in
green, each question's points in green (full), red (none) or blue (part). In a black and white
print the marks still tell: the answer given is ringed, the correct one underlined (a line
above the first question says so).

**Left page** shows how often each student left the exam page and for how long;
click it for when and how (another tab, another program, a reload).

**Network and device** shows where each submission was made from. The database
records the IP address of every start, check-in, upload and submission (from
Cloudflare's header, which a browser can't fake), with the device and browser. The
**class network** is the address most submissions came from: a submission made
(even partly) from another one says so. Click it for each network with its
internet provider and place (looked up at ipwho.is when you open it, so your browser
sends those addresses there; a university network shows as its provider), the times
and number of check-ins, the device's screen, time zone, language and graphics, and
a warning when the same browser took the exam for another student. Web pages can't
see Wi-Fi names (SSID) or an exact location. Students are told that their network
and device are recorded. In grading,
a file answer has **Download**. Uploaded files are in Supabase Storage, whose free
plan holds 1 GB in all: once you have the Submissions ZIP, **Delete files** frees
the space (grades and the other answers stay). Deleting an exam deletes its files, and
[Recently deleted](#recently-deleted) can't bring them back.

| Role | Exams tab | Students tab |
|---|---|---|
| **Admin**, **Lecturer** | Everything | Everything |
| **Student** (teaching assistant) | Views exams and submissions, grades | Views |

Exam passwords are stored hashed, so a saved one can't be shown again: the editor
says that a password is saved, and typing a new one replaces it. Note it down when
you set it.

### How students sign in

Students use **Syllatest**, the exam page at `/exam/`. Nothing on it can be selected
(except in the fields they type in), and the right-click menu is off. What students type
has no spell check or autocorrect (the browser's, nor Grammarly's) and no autofill. The
exam password fields (here and in an exam's settings) show dots but are not password
fields, so password managers neither offer to save them nor fill them in, for the next
student at a shared computer either; the student ID no. field doesn't suggest earlier ones.
The sign-in card has a switch, **Student ID No. | Exam Code**, with the chosen way's form
under it and one **Sign in** button: Student ID No. at first, then the way last chosen on
that computer. **Sign in with Google** is a small button under the card, so it is never
picked by mistake for the card's own. Exam codes and passwords are case-sensitive.

Someone [signed in already](#signing-in-and-out) on another page finds their exams here at
once. Lecturers and admins get the sign-in card with **Manage exams** in the place of Google's
button; signing in with Google here takes them straight there (`exam/manage/`).

| Method | How |
|---|---|
| **Google** | Their Google email must match the email on a class list. The dashboard shows their current courses with semester and academic year, then **Past courses** (archived) with their grades. |
| **Student ID No.** | Temporary, for taking one exam: the student ID no. and that exam's password, from an hour before it starts until it ends. Not once the student has submitted it (unless you hand it back), and not after the end: changing the exam's time opens it again. It opens only the exam whose password was used: another exam (one at the same time, say) needs a sign-in with its own password. Starting that exam doesn't ask for the password again, and when it is open, Start opens at once. The sign-in ends with the exam; other and past courses need Google. A refused sign-in says why: not open yet (with when), over, or already submitted. |
| **Exam Code** | Exam code and the exam password, for anonymous exams. No name is recorded. Both are case-sensitive. |

Google is for the dashboard and grades, any time. To start an exam, a student
must sign in the way that exam asks for: **Student ID No.** exams need the student ID no.
and the exam password (so only those in class can start them), **Google account**
exams need Google. Students without a student ID no. on the list sign in with Google.
A wrong student ID no. or password just says so. A student signed in with Google has
**Sign out to start** on a **Student ID No.** exam: it signs them out, and opens the form for the
student ID no. and the exam password.

**One device at a time.** While a student ID no. sign-in or an exam is open, the page
checks in every 30 seconds, with the answers so far. Another computer can't sign in
with that student ID no., or open that exam (or that exam code), meanwhile: it is told to
sign out on the other device first. This is per student, so students who use one
lab computer in turn don't block each other. If that computer crashed, another one can take
over 2 minutes after it went silent, and carries on from the answers it last sent;
the move is recorded with the submission. Signing out frees the computer at once.
A student ID no. sign-in ends after 30 minutes without the page checking in, or without
a click or a key (not during an exam); a Google one, as on the other pages. This stops
two people using one student ID no. or exam code at once; it can't tell where a computer
is (see **Network and device** below).

**Shared computers.** Submitting signs the student out, so the next student at the
computer starts at the sign-in card; with Google, on all pages, except on the student's own
phone. Answers still waiting for the connection are handed in for the student who gave them,
whoever signs in next. An exam whose page has been gone for more than 2 minutes (the computer
off, the browser closed) is not opened again until someone signs in: the student signs in
again (or enters the exam code and password again) and carries on with the answers saved on
that computer. A quick reload carries on at once.

**Grades of anonymous exams.** Once results are published, a student chooses
**Grade** on the sign-in page (no sign-in needed), picks the course and semester,
and enters their exam code. Signed in, each course card on the dashboard has its
own exam code box. A lookup only searches that one course and semester, because
exam codes are reused in other semesters. Nothing is saved, and the request is
sent without the student's session, so it is never tied to their account. Anyone
who has an exam code can see that code's grade in that course, though not whose it
is. Supabase's request logs do record IP addresses; in an exam hall, those are
usually the university's shared address.

**Archived courses.** Students still see an archived course under **Past
courses**, with their grades and exam code lookups, but cannot start its exams.

### Exam database

The tables are in the private `exam_private` schema. The API does not expose
it, and it has row-level security with no policies. Everything goes through the
`public.exam_*` functions, which check the caller themselves:

1. [supabase/exams/1-schema.sql](supabase/exams/1-schema.sql): tables and helpers (applied).
2. [supabase/exams/2-functions.sql](supabase/exams/2-functions.sql): the functions the
   editor and `/exam/` call, after bringing the applied tables up to date (optional
   student ID no., the Exam Code column; no attendance, saved exam codes or class password;
   exam settings, the leave record, question images, uploads). It also creates the
   private Storage bucket `exam-uploads` and its policies: students can put a file
   only where `exam_upload_start` allowed it, for that exam while it takes answers;
   the course's lecturers, admins and assistants read the files, and its lecturers
   and admins delete them. Run it in the Supabase SQL editor. It is safe to run
   again; run it again after each update, and publish the website at the same time
   (not during an exam): the exam page and the functions must match.
3. Supabase's **Redirect URLs** must allow `https://syllabase.al/exam/`, where Google
   sign-in returns; `https://syllabase.al/**` already covers it. Google Cloud needs no
   change: Google returns to Supabase's own callback, as for the editor. Lecturer websites
   link to this address; they do not host `/exam/`.

A course's exams, class list and submissions follow it when it is archived,
restored or deleted. The editor does this right after the course moves. If that
step fails, the same browser retries it the next time an Exams or Students tab
opens.

## Maintenance

### What needs publishing?

| Change | Where to make it |
|---|---|
| People, roles, assignments or course content | Save in the admin. No website upload is needed. |
| HTML, JavaScript or CSS | Publish the changed files together, including references to renamed files. |
| Teaching permission functions or policies | Update them in Supabase before publishing code that needs them. |
| Exam functions ([supabase/exams/](supabase/exams/)) | Run the changed SQL in Supabase before publishing code that needs it. |
| Uploads ([supabase/uploads/student-uploads.sql](supabase/uploads/student-uploads.sql)) | Run it once in Supabase, after the exam functions, and publish the website with its `upload/` folder; the editor hides **Upload** until then. |
| Programmes ([supabase/teaching/programmes.sql](supabase/teaching/programmes.sql)) | Run it once in Supabase; the website hides programmes until then. |
| Holiday decorations ([supabase/teaching/holidays.sql](supabase/teaching/holidays.sql)) | Run it once in Supabase; until then Settings has no **Holiday decorations** and they are on everywhere. |
| Recently deleted ([supabase/backup/recently-deleted.sql](supabase/backup/recently-deleted.sql)) | Run it once in Supabase, after the exam functions; the editor hides Recently deleted until then. |
| EIS timetable proxy | Redeploy the Supabase Edge Function; publishing the website does not deploy it. |

The shared settings in [js/config.js](js/config.js) also apply to lecturer
websites. They keep the same copyright name and years and link Home to their own
website root. They show the cat companion only if their file opts in with
`data-teaching-cat` (see [After upload](#after-upload)); `catCompanion` then
applies to them too. This file is public: service-role keys and secrets must not
go in it.

The separate timetable panel still uses the `public.admins` access list.
Teaching Settings do not manage that list.

### Recently deleted

What is deleted in the editor is kept for **30 days** and can be put back:

- **A course's:** its ⋯ menu (beside Preview) → **Recently deleted**, for its lecturers and
  admins. One entry per action, newest first: content removed in a save (a module with its
  files, an announcement, a link, an Info field), an exam with its submissions, questions
  taken out of an exam or the question pool, a submission, students or exam codes taken off
  the lists. **Restore** puts it back where it was: a module with its files, a file in its
  module (also when the modules were reordered since), a question at its old place in its exam
  (answers and grades follow it, as when the questions are saved), a student back to their
  submissions. What can't go back stays, with the reason (a student who has submitted again,
  a question whose exam is deleted, a file whose module is: restore that first).
- **Whole courses:** the sidebar's **Deleted courses**, for admins: the course with its
  content, lecturers and exam data. Not while another course has its name.

It is kept in the database (the private `bin` schema), not in Storage: a deleted row moves
there, so deleting doesn't make the database bigger, it only frees the space 30 days later.
The bin keeps at most 50 MB, the oldest going first past that. **Files students uploaded are
not kept** (Storage's free 1 GB would fill): download them before deleting an exam, an upload
box or their files. Submissions handed back are kept with the attempt, not here. Run
[supabase/backup/recently-deleted.sql](supabase/backup/recently-deleted.sql) in Supabase, again
after it changes; until the first time the editor doesn't show Recently deleted.

### Installing as an app

Browsers offer to install the site as an app (Chrome's and Edge's Install, Safari's
Add to Home Screen). [favicon/site.webmanifest](favicon/site.webmanifest) opens
the homepage; [favicon/exam.webmanifest](favicon/exam.webmanifest), linked from
`/exam/`, installs **Syllatest**, which opens the exam page;
[favicon/timetable.webmanifest](favicon/timetable.webmanifest), linked from `/timetable/`,
installs the **Timetable**. Lecturer folders use
[favicon/lecturer.webmanifest](favicon/lecturer.webmanifest), which has no
start address on purpose: each folder installs as an app opening on itself. Each
manifest needs its 192 and 512 pixel icons listed with `"purpose": "any"`;
`maskable` alone is not enough for Chrome.

### Icons and logos

Syllabase's icons are in [favicon/](favicon/); under the same names, Syllatest's are in
[favicon/exam/](favicon/exam/) and the timetable's in
[favicon/timetable/](favicon/timetable/). Other sites link to them: keep the names. `favicon.svg` holds
two drawings, a simpler one for 40 px and less, and changes colour with the browser's theme.
The PNG and the ICO cannot, so their colours show on both light and dark tabs. Keep
`sizes="32x32"` on the pages' `favicon.ico` link: without it Chrome and Edge show the ICO
instead of the SVG.

Lecturer folders use Syllabase's icons; [favicon/epoka/](favicon/epoka/), theirs until December
2026, is no longer used here. The buttons of the homepages and the 404 page show the three
`favicon.svg` files.

The logos are in [miscellaneous/](miscellaneous/) (`syllabase_logo`, `syllatest_logo`): SVG,
PNG, and PNG without background, each with a `_dark` version for dark backgrounds.

## File reference

The folders follow the page URLs: `index.html` at the root is the editor;
`courses/index.html` is the public course page. Shared scripts and styles live in
`js/` and `css/`.

### Pages and shared helpers

| File | Purpose |
|---|---|
| [courses/index.html](courses/index.html) | Public course page |
| [404.html](404.html) | Missing addresses; corrects mistyped lecturer links |
| [js/course-page.js](js/course-page.js) | Public catalog, course content, navigation and interactions |
| [js/cat-lines.js](js/cat-lines.js) | What the cat says on the course pages: general lines, the course's own, and those of its subject |
| [js/config.js](js/config.js) | Shared service addresses, public keys, branding and theme |
| [js/sites.js](js/sites.js) | Lecturer website URLs, public data requests and download HTML |
| [js/account.js](js/account.js) | `Account`: the one Google sign-in of all pages, Google's prompt, and the person's photo with its menu |
| [js/session-guard.js](js/session-guard.js) | Ends a sign-in unused for too long, never while there is unsaved work |
| [js/manage-loader.js](js/manage-loader.js) | Mounts another page at an address: the editor as Syllatest (`exam/manage/`), and the timetable panel (`timetable/manage.html`) at `/timetable/?manage` |
| [js/not-found.js](js/not-found.js) | The site's 404 page for addresses that are not pages: `?admin`, or `timetable/manage.html` opened on its own |
| [js/timetable.js](js/timetable.js) | EIS timetable rendering; also used by `/timetable/` and the editor's previews |
| [js/icons.js](js/icons.js) | Icon fields: `<i>` tags to classes, live previews; the editor's icon picker; editor and timetable panel |
| [js/skeleton.js](js/skeleton.js) | Picks each page's loading skeleton before it paints: signed in or out, and the course's colour |
| [js/rows.js](js/rows.js) | Rows that swipe sideways fade at an edge with more past it; wrapped button groups round each line's ends |
| [js/pick.js](js/pick.js) | Dropdown lists in the site's style on every page: opening a select shows its options in a rounded list (keyboard, typing and touch work) while the select keeps the value |
| [js/dialogs.js](js/dialogs.js) | Dialogs on the editor, exam page and timetable panel: Escape, a click outside, the × and Back close the top one (asking before typed changes are lost); stacking and sizes |
| [embed.js](embed.js) | Permanent loader used by uploaded lecturer files |
| [css/main.css](css/main.css) | Shared components, public course styles and the loading skeletons' colours and motion |

### Editor

| File | Purpose |
|---|---|
| [js/course-editor.js](js/course-editor.js) | Course forms, permissions and saving |
| [js/course-finder.js](js/course-finder.js) | Course list on the homepage and `?manage` sign-in page |
| [js/access-settings.js](js/access-settings.js) | People, roles, assignments and website downloads |
| [js/suggest.js](js/suggest.js) | Suggestion lists under fields, and the file types the Subtitle suggests |
| [js/course-exams.js](js/course-exams.js) | Exams and Students tabs: exam editor, grading, exports, class list and exam codes |
| [js/course-uploads.js](js/course-uploads.js) | Uploads: a box's list of files, what was recorded with each, downloads (one, several or a ZIP) and deleting |
| [js/recently-deleted.js](js/recently-deleted.js) | Recently deleted: a course's deleted content, exams, questions and lists, and deleted courses, put back |
| [css/editor.css](css/editor.css) | Editor layout and controls; also used by the timetable panel and exam page |
| [css/course-exams.css](css/course-exams.css) | Exams and Students tabs, and uploads |
| [css/access-settings.css](css/access-settings.css) | Settings layout |
| [css/home.css](css/home.css) | Homepages: sign-in card, its buttons and course list |

The scripts are separated by responsibility, so public pages do not load the
editor and shared helpers do not need duplicate copies. They use browser globals:
keep configuration and helpers before the page controller in the HTML.

`embed.js` reads the central HTML and loads its assets in that order. Keep its
address, supporting files, Supabase project and lecturer website IDs available
so existing uploads continue to work.

### Exams

| File | Purpose |
|---|---|
| [exam/index.html](exam/index.html) | Student exam page: sign-in, dashboard, taking an exam, results |
| [exam/js/common.js](exam/js/common.js) | Theme toggle, footer, notifications and confirm dialog |
| [exam/js/store.js](exam/js/store.js) | `examStore`: the student ID no. sign-in, every `exam_*` call the page makes, and file uploads |
| [exam/js/integrity.js](exam/js/integrity.js) | While an exam is taken: the name watermark, leaving the page and the countdown |
| [exam/js/taking.js](exam/js/taking.js) | Taking an exam: questions and their images, file answers, timer, autosave, backup and submission |
| [exam/js/scripts.js](exam/js/scripts.js) | Dashboard, results, grades by exam code, and previews from the course editor |
| [exam/css/styles.css](exam/css/styles.css) | Exam page styles on top of `css/main.css` and `css/editor.css` |
| [supabase/exams/](supabase/exams/) | Exam tables and `exam_*` functions (see [Exam database](#exam-database)) |

### Uploads for students

| File | Purpose |
|---|---|
| [upload/index.html](upload/index.html) | The upload page |
| [upload/js/uploader.js](upload/js/uploader.js) | `Uploader`: a box's rules, checking and sending files |
| [upload/js/card.js](upload/js/card.js) | `UploadCard`: what a student sees of a box, on the upload page and on the course page |
| [upload/js/scripts.js](upload/js/scripts.js) | The upload page around the card |
| [upload/js/mini.js](upload/js/mini.js) | The card opened on the course page, loaded when a course has a box |
| [upload/js/file-details.js](upload/js/file-details.js) | Reads what a file says about itself (Office, PDF, photos, drawings, ZIP) and the device, in the browser |
| [upload/css/card.css](upload/css/card.css) | The card's styles, for both |
| [upload/css/styles.css](upload/css/styles.css) | Upload page styles on top of `css/main.css` and `css/editor.css` |
| [upload/css/mini.css](upload/css/mini.css) | The card's place on the course page |
| [supabase/uploads/student-uploads.sql](supabase/uploads/student-uploads.sql) | The records, rules, `upload_*` functions and the Storage bucket (see [Uploads](#uploads)) |

### Supabase

| File | Purpose |
|---|---|
| [functions/eis-timetable/index.ts](supabase/functions/eis-timetable/index.ts) | Fetches public EIS timetables, and passes EPOKA's pictures (lecturer photos) through, so browsers on EPOKA's network don't ask to allow access to the local network |
| [teaching/shown-photo.sql](supabase/teaching/shown-photo.sql) | Profile photo: the photo address, else the Google photo |
| [teaching/programmes.sql](supabase/teaching/programmes.sql) | Study programmes, a course's programmes, and Stando's programmes copied with the same ids |
| [teaching/holidays.sql](supabase/teaching/holidays.sql) | Holiday decorations, on or off for each lecturer |
| [backup/recently-deleted.sql](supabase/backup/recently-deleted.sql) | Recently deleted: keeps what is deleted for 30 days (the `bin` schema), and the `bin_*` functions that list and restore it |

## Troubleshooting

| Problem | What to check |
|---|---|
| Sign-in returns to the central website | The exact lecturer manage URL (`…/?manage`) is in Supabase's Redirect URLs, including `www` if used. |
| Signing in on a local test server ends on `syllabase.al` | Add the local address to Supabase's Redirect URLs, such as `http://localhost:5500/**`. |
| A lecturer folder's `?manage` still looks old when tested locally | Lecturer files load the app from `https://syllabase.al/`, so they show the published version. Publish the changes, or test the local version at `/` and `/?manage`. |
| Google's prompt does not appear on the homepage, or the Drive picker fails | The website's origin is in the Google Cloud Console OAuth client's Authorised JavaScript origins. The prompt also needs someone signed in to Google in that browser, and stays away for a while after it was closed with its ×. |
| Google's prompt appears but waits for a click | It does after **Sign out**, with several Google accounts, the first time on a website, and when it signed in by itself less than 10 minutes ago (Google's rule). |
| Drive, Upload or Sharing says Google's window was blocked | Allow pop-ups for the website in the browser, then try again. Google asks for Drive access in that window. |
| Uploading says the Google Drive API is turned off | Turn on the Google Drive API in the Google Cloud project (APIs & Services → Library). |
| An upload is not shared | Google Workspace may block "Anyone with the link" sharing. Share the file in Google Drive, or ask the Workspace admin. |
| Website download is unavailable | Save the account as Lecturer or Admin. If the problem persists, have the site administrator check the website download functions in Supabase. |
| A course is missing | Check its assignment and whether it is archived. On `/courses/`, check the main page owner's courses. |
| Settings lists no Programmes and courses show none | Run [supabase/teaching/programmes.sql](supabase/teaching/programmes.sql) in Supabase. |
| A lecturer is missing from a course page | Check their assignment, and that they have a name to show (see [Profiles](#profiles)). |
| A page looks half updated just after publishing | Browsers keep the website's files for up to 10 minutes. Reload with Ctrl+F5 (⌘⇧R on a Mac), or wait. |
| A renamed script or stylesheet fails to load | Publish the referencing HTML and the renamed file together, then reload. |
| The Exams tab says the exam database functions are not installed | Run [supabase/exams/2-functions.sql](supabase/exams/2-functions.sql) in Supabase. |
| No **Upload** among the + buttons | Run [supabase/uploads/student-uploads.sql](supabase/uploads/student-uploads.sql) in Supabase, then reload. |
| A student is told they are not on the class list on `/upload/` | Their Google email must match the email on the course's Students tab. |
| Google sign-in on `/upload/` ends on the course list | Supabase's Redirect URLs must allow `https://syllabase.al/upload/` (for example through `https://syllabase.al/**`). |
| No **Holiday decorations** in Settings | Run [supabase/teaching/holidays.sql](supabase/teaching/holidays.sql) in Supabase, then reload. Only lecturers and Admins have it. |
| No **Recently deleted** in a course's ⋯ menu | Run [supabase/backup/recently-deleted.sql](supabase/backup/recently-deleted.sql) in Supabase, then reload. It shows for lecturers and admins only. |
| A student is told they are signed in on another device | They should sign out there. If that computer crashed, they can sign in on another one 2 minutes after it stopped. |
| A student's upload is refused by a security policy, or Add image fails | Run [supabase/exams/2-functions.sql](supabase/exams/2-functions.sql) again: it creates the images table, the `exam-uploads` bucket and its policies. |
| A student signs in with Google and reads "You are not registered in any courses yet." | Their Google email must match the email on the course's Students tab. |
| Student ID No. sign-in says "Wrong student ID no. or password" | The student must be on an active course's Students tab with that student ID no., and use the password of a visible **Student ID No.** exam of that course, from an hour before it starts until it closes. |
| Saving students says another course has a different email or student ID no. | A student keeps one student ID no. and email in every course. Correct the paste, or the student in the other course (archived ones included). |
| Google sign-in on `/exam/` ends on the course list | Supabase's Redirect URLs must allow `https://syllabase.al/exam/` (for example through `https://syllabase.al/**`). |
