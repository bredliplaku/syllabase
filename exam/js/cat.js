/* The cat companion of the course pages (bredliplaku.com/js/cat-companion.js, shared with the
   other websites), here only while an exam is taken, with lines about exams to pass the time.
   A press shows a line in its bubble. It never opens anything (data-easter-egg="false" in
   index.html): a new tab would count as leaving the page (js/integrity.js).
   config.catCompanion === false takes it away. */
const examCat = (() => {
    // Emojis sparingly: only two of the Albanian cheers have one.
    const LINES = [
        // About the exam
        "Read the question twice. I read my food bowl three times. It still said 'empty'.",
        "Stuck? Skip it and come back later. That's how I deal with closed doors.",
        "Press Confirm on each answer. I confirm things by knocking them off the table.",
        "Deep breath in... and out. You've got this.",
        "No wandering off to other tabs: the page notices. I notice too. I always notice.",
        "Show your working. Partial marks are like half a treat: still a treat.",
        "Your first instinct is often right. Mine is always 'nap'.",
        "Check your units. Metres, not meows.",
        "I'm not allowed to help. Officially. Unofficially, I also don't know the answer.",
        "Finished early? Look over your answers. I'll be here, supervising.",
        "The timer ticks, I purr. Same rhythm, very different stress levels.",
        "A long answer? Plan it first, then write. Like stalking a laser dot.",
        "Every confirmed answer is a tiny victory. Celebrate quietly.",
        "Mind gone blank? Write down what you do know. It warms the brain up, like a sunbeam.",
        "Multiple choice tip: rule out the silly ones first. Like 'cats dislike naps'.",
        "I believe in you. I also believe in second breakfast.",
        "Hard question? Stare at it like I stare at a wall. Eventually something shows up.",
        "Neat handwriting isn't needed here. Neat thinking is.",
        "Blink slowly at the question. It's a sign of trust. It may trust you back.",
        "Keep your answers short and clear. Like my demands: food, now.",
        "If a question looks impossible, it's probably just a long one in disguise.",
        "Exams are temporary. Naps are forever.",
        "I once sat an exam. Literally. I sat on it. Top marks for comfort.",
        "Spelling counts less than you think. Unless it's my name. Spell my name right.",
        "Calculators are allowed if your lecturer says so. Paws are always allowed.",
        "Your lecturer can't see me. I'm the only invigilator who naps on the job.",
        "If you can explain it to a cat, you understand it. Go on, I'm listening. Mostly.",
        "Don't panic when others look busy. They might just be drawing cats in the margin.",
        "When this is over, you deserve a snack. I deserve one too, for moral support.",
        "Rereading your answer? Good. I reread the room before every jump. Mostly.",
        "Clicking me doesn't add marks. I checked. Twice.",
        "I'm guarding your answers. Nobody gets past me. Except the cleaner. And the sunbeam.",

        // From the course pages
        "Go on, click me again. I dare you.",
        "I am not a button. I am a supervisor. Please show some respect.",
        "Was that click necessary? I was in the middle of a very important... thought.",
        "Don't worry, I'm supervising. Every click you make is being carefully monitored from this very comfortable spot.",
        "That clicking sound from your keyboard is disrupting my nap. Please type softer.",
        "Exam stress? Sounds hard. You should probably pet me after. It helps.",
        "Psst. I helped build this page... mostly by sitting on the keyboard.",
        "I'm not sleeping, I'm compiling. It's a very complex process.",
        "Your computer is warm. This is good. It is performing its primary function as a heated bed.",
        "If I fits, I sits. This is the first law of feline physics.",
        "I think, therefore I am... sleepy.",
        "Blinking slowly at you. That's a sign of trust, you know.",
        "Need a study buddy? I'm available for moral support, provided it doesn't involve moving.",

        // Shqip
        "Suksese në provim! 🤞",
        "Qetësohu, ke kohë. Lexoje pyetjen me kujdes.",
        "Mund t'ia dalësh! 💪",
    ];

    // A line about this exam now: the whole minutes left (19:59 is 19, by the server's clock),
    // or how many questions have an answer.
    function liveLine() {
        const ms = typeof timeLeftMs === 'function' && typeof examEndTime === 'number' ? timeLeftMs() : NaN;
        const left = Math.floor(ms / 60000);
        const counts = typeof getAnswerCounts === 'function' ? getAnswerCounts() : null;
        const options = [];
        if (left > 1) options.push(left > 30
            ? `${left} minutes left. Plenty of time. Not nap time, sadly.`
            : `${left} minutes left. Keep going, steady paws.`);
        if (counts?.required) options.push(counts.allAnswered
            ? 'Everything is answered! Submit it, then go and have a nap. I insist.'
            : `${counts.answered} of ${counts.required} answered. I have answered none, but I am a cat.`);
        return options[Math.floor(Math.random() * options.length)] || '';
    }

    // The exam never waits for the cat's script (another website's): it is set up when the script
    // arrives, and shows then if an exam is being taken.
    let shown = false;
    function setup() {
        // One time in four a line about the exam (when there is one), otherwise one of the lines.
        window.CatCompanion?.configure({
            messages: () => Math.random() < 0.25 && liveLine() || LINES[Math.floor(Math.random() * LINES.length)],
        });
    }
    setup();
    document.addEventListener('load', event => {
        if (!/\/cat-companion\.js(\?|$)/.test(event.target?.src || '')) return;
        setup();
        toggle(shown);
    }, true);

    // Shown while an exam is taken (showView), gone otherwise.
    function toggle(on) {
        shown = on;
        if (window.TEACHING_CONFIG?.catCompanion === false) {
            window.CatCompanion?.configure({ enabled: false });
            document.getElementById('cat-companion')?.remove();
            return;
        }
        window.CatCompanion?.toggle(on);
    }

    return { toggle };
})();
