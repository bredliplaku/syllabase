// What the cat says on the course pages (js/course-page.js gives it these; its lines during
// exams are in exam/js/cat.js). Three kinds, mixed:
//
//   general   on every course
//   course    on every course too, filled in with the course's title and one of its modules,
//             so a new course needs nothing here
//   subjects  only on the courses of a subject, so that no lecturer's page jokes about
//             another's. The key is the letters of the course's code: MTH for MTH 101
//
// Two rules for every line: correct enough for that subject's lecturer, and nothing that could
// offend (no politics, religion or people, no jokes about lecturers or a course being dull).
//
// A new subject is one more entry in `subjects`. A subject without one has the other two.
(() => {
    const general = [
        // --- Study "Encouragement" ---
        "That's a lot of reading material. Have you considered just absorbing it through osmosis while you nap? 😴",
        "I see you have a deadline. I, too, have a deadline... for my next nap.",
        "Remember to take breaks. I recommend a 4-hour break for every 15 minutes of work. It's about balance. ⚖️",
        "You look stressed. Have you tried purring? It's been shown to lower heart rate. My heart rate, specifically.",
        "Is that a textbook or a doorstop? The line is often blurry. 🤔",
        "The key to productivity is a well-placed nap on the keyboard. It forces a mandatory break.",
        "You're still here? I admire your dedication. I'm on my third nap.",

        // --- Grade & Course Commentary ---
        "A CC grade? Excellent. It obviously stands for 'Cat Companion' approved. 👍",
        "That final exam percentage looks... significant. 😬",
        "Final exam coming up? Sounds stressful. You should probably pet me. It helps.",
        "Ah, the homework section. Also known as the 'generous donation to my nap-time-on-warm-laptop fund'.",

        // --- Technical "Support" ---
        "Psst. I helped build this page... mostly by sitting on the keyboard.",
        "I'm not sleeping, I'm compiling. It's a very complex process. ⏳",
        "Your computer is warm. This is good. It is performing its primary function as a heated bed.",
        "I have de-bugged your code by chasing the cursor. You're welcome. 😼",
        "The page is loading slowly because the data packets have to travel around me. I am a significant physical object.",
        "I've optimized the CSS. By sleeping on the warm laptop, I prevented the human from adding more `!important` tags.",

        // --- Sassy & Interactive ---
        "Go on, click me again. I dare you. 👀",
        "I am not a button. I am a supervisor. Please show some respect.",
        "Was that click necessary? I was in the middle of a very important... thought. 🤫",
        "Ah, the human requires attention. A brief scratch behind the ears would be an acceptable offering. 👑",
        "That clicking sound from your keyboard is disrupting my nap. Please type softer.",
        "Don't worry, I'm supervising. Every click you make is being carefully monitored from this very comfortable spot.",

        // --- Philosophical Musings ---
        "The meaning of life is finding the perfect sunbeam. Everything else is just... filler. ☀️",
        "If I fits, I sits. This is the first law of feline physics.",
        "To nap, or not to nap? That is the question. And the answer is always to nap. 😌",
        "My bones are merely a suggestion. It allows for optimal napping positions.",
        "I think, therefore I am... sleepy. 🥱",

        // --- General Commentary ---
        "You work hard so I can live a life of leisure. I appreciate your contribution to my well-being.",
        "Alert! The red dot has been sighted. All other tasks are now low priority. 🔴",
        "Blinking slowly at you. That's a sign of trust, you know. 😉",
        "Need a study buddy? I'm available for moral support, provided it doesn't involve moving.",
        "I see the food bowl is only 98% full. We need to talk about these service levels. 📉",
        "Sunbeam detected on the floor. Relocating to primary charging station.",

        // --- Local Albanian Flavour ---
        "Kalofsh një ditë të bukur!",
        "Mirë se vjen!",
        "Suksese në provime! 🤞",
        "Si je? Shpresoj që ditën e ke pasur të mbarë.",
        "Mos u streso, bëj një pushim.",
        "Po vjen koha e kafes. ☕"
    ];

    // They must suit any title, a serious one too: about studying, never a joke on the topic.
    const course = [
        "{course} deserves your full attention. So do I, but I can wait.",
        "Studying {course}? I'll sit here and keep you company.",
        "I have perfect attendance in {course}. I live on this page.",
        "Good luck with {course}. A slow blink means I believe in you.",
        "I'll stay here while you read “{module}”. Take your time.",
        "Reading “{module}”? Short breaks help. I take long ones.",
        "Explaining “{module}” out loud helps you learn it. I'm a good listener."
    ];

    // The programmes' own subjects, then those taught to all of them.
    const subjects = {
        // Civil Engineering
        CE: [
            "Don't worry about that quiz score. The only thing that truly matters is the structural integrity of this cardboard box.",
            "My box is designed for one cat, with a safety factor of 2. Please don't test it with a second cat.",
            "I'm sitting in the middle of the shelf. A point load at midspan: the worst case, and the best view.",
            "However far I stretch, I go back to my original shape. I stay within the elastic limit.",
            "I'm the original free body. You may draw my diagram.",
            "A section through this box would show one cat, hatched."
        ],
        // Architecture
        ARCH: [
            "Form follows function. My function is sleeping, so my form is a circle.",
            "I walked through your model. The doors were too small. They aren't any more.",
            "Less is more, except in the food bowl.",
            "Your site analysis missed the sunbeam. I've marked it by lying in it.",
            "At 1:100 I'm taller than most buildings. Keep that in mind at the review."
        ],
        // Interior Design
        ID: [
            "The sofa needed more texture. You're welcome.",
            "Every room needs a focal point. You're looking at it.",
            "I've arranged the cushions. They're all under me.",
            "The curtains have a fringe now. No charge.",
            "The main route through this room leads to the food bowl. Please keep it clear."
        ],
        // Computer Engineering
        CEN: [
            "I've tested every key on your keyboard. They all work. You also have 14 new files.",
            "I respond to interrupts only. The tin opener has the highest priority.",
            "My memory is volatile. I've already forgotten that you fed me.",
            "There are 10 kinds of cats: those who sleep on the router and those who haven't found it yet.",
            "Garbage collection ran at 3 a.m. That was the noise from the kitchen."
        ],
        // Software Engineering
        SWE: [
            "New issue: the bowl is empty. Steps to reproduce: look at it.",
            "I found a bug near your desk. It's fixed. It was delicious.",
            "I've reviewed your code by lying on it. Approved.",
            "I like to push. To the main branch, off the table, it's all the same to me.",
            "My requirements are clear and never change: food, sun, box."
        ],
        // Electronics and Digital Communication Engineering
        ECE: [
            "Stroke me on a dry day and we'll both learn something about static electricity.",
            "Try to move me off this circuit board and you'll meet some resistance.",
            "A meow carries one bit of information: hungry, or very hungry.",
            "Everything on this table will be connected to ground. I'm working on it.",
            "My attention has a very narrow bandwidth. Tuna gets through."
        ],
        // Business Administration
        BUS: [
            "I've set one goal for this quarter, and it's measurable: grams of food.",
            "I delegate everything: food, cleaning, opening doors.",
            "I had a meeting with the fridge. We've agreed to meet again.",
            "Customer feedback on breakfast: late. Two stars.",
            "My strength is napping, my weakness is tuna, my opportunity is your lap, my threat is the vet."
        ],
        // Economics
        ECO: [
            "They say there's no such thing as a free lunch. I've had one every day.",
            "The opportunity cost of getting up is one nap.",
            "The marginal utility of a second dinner hasn't started to fall yet. Let's try a third.",
            "I have a monopoly on this chair.",
            "In the long run, we all nap."
        ],
        // Banking and Finance
        BAF: [
            "I'd like to make a withdrawal. The account is the fridge.",
            "Diversify. I have six places to sleep.",
            "Past meals are no guarantee of future meals. That's why I ask every hour.",
            "Compound interest: feed one cat, and it brings another, and each of those brings another.",
            "This sunbeam pays a daily return, except when it's cloudy."
        ],
        // Accounting and Financial Technology
        AFT: [
            "Debit the tuna, credit the human.",
            "I've audited the food cupboard. Some items are missing, and I'm not taking questions.",
            "The sofa has depreciated since I moved in. Straight line, one scratch a day.",
            "I'm closing the books. And my eyes.",
            "I'm listed under assets. Please ignore what the sofa says."
        ],
        // FinTech
        FINT: [
            "I accept contactless payments: put the food down and step back.",
            "Payment declined. The cat is lying on the card.",
            "Proof of work is tiring. I've moved to proof of steak.",
            "Open banking is good. Open tins are better.",
            "I keep my naps on a blockchain: each one follows the last, and none can be taken back."
        ],
        // Business Informatics
        BINF: [
            "SELECT * FROM kitchen WHERE fish = TRUE. One row will do.",
            "I've mapped the process: meow, wait, meow louder, food. Two of the steps can go.",
            "I've automated breakfast. I press the human at 5 a.m. and food comes out.",
            "The system isn't down. It's under me.",
            "I've gathered the requirements. There's one user, and it's me."
        ],
        // Business Intelligence and Data Science
        BIDS: [
            "I've cleaned your data. I licked it twice.",
            "I'm not an outlier. I just like to lie outside.",
            "Correlation isn't causation, but food does appear every time I shout.",
            "My model predicts dinner at six. Since five, it has predicted it every minute.",
            "I'm overfitting. This box was made for a smaller cat."
        ],
        // International Marketing and Logistics Management
        IML: [
            "The parcel arrived on time. I kept the box.",
            "Last-mile delivery is from the fridge to my bowl. It's always the slowest part.",
            "Just-in-time is fine for factories. My bowl needs safety stock.",
            "My target market: people holding tuna.",
            "I'm held up at customs. Someone has to open this door."
        ],
        // Political Science and International Relations
        PIR: [
            "I use soft power. Feel this paw.",
            "The food bowl is on the agenda again. I put it there.",
            "The dog and I have signed a treaty. It lasts until dinner.",
            "I've called a summit in the kitchen. Your attendance is expected.",
            "I've used my veto. The bath is cancelled."
        ],
        // Law
        LAW: [
            "They say possession is nine tenths of the law. I'm in possession of your chair.",
            "I plead not guilty. The vase was already on its way down.",
            "You fed me once at 5 a.m. I call that a precedent.",
            "What the dog told you is hearsay.",
            "Objection! The bowl is empty, and the facts speak for themselves."
        ],
        // Mathematics
        MTH: [
            "Don't forget the + C. It stands for 'cat'.",
            "I nap on a closed interval. It includes both endpoints.",
            "I haven't moved since breakfast. My derivative is zero.",
            "As dinner time approaches, I approach the kitchen. That's a limit.",
            "My naps are continuous: no jumps, no gaps.",
            "There's a 90% chance I'm asleep. The other 10% is dinner.",
            "I land on my feet with probability 1. Please don't run the experiment.",
            "I walked across the keyboard at random. Expected value: one email to your lecturer.",
            "I've proved that your chair is mine. The proof is trivial and is left to the human.",
            "The shortest path between two points goes across your keyboard.",
            "Five cats, four boxes: someone has to share. That's the pigeonhole principle. I'd like to meet the pigeons."
        ],
        // Physics
        PHY: [
            "An object at rest stays at rest until a force acts on it. In my case, dinner.",
            "Every glass on this table is an experiment in gravity. The results agree so far.",
            "Work is force times displacement. I haven't moved, so I've done none.",
            "I land on my feet and conserve angular momentum. It takes practice.",
            "Nobody asked the cat about Schrödinger's box. I'd have said: nice box, bad plan."
        ],
        // Chemistry
        CHM: [
            "I'm the cat in catalyst. Things happen faster around me, and I come out unchanged.",
            "Three states of matter: solid when asleep, liquid in a box, gas when I hear the vet.",
            "The sound of a tin opener lowers my activation energy.",
            "I'm a noble cat. My bowl is full and I don't react with anyone.",
            "A mole is 6.022 × 10²³ of something. I've only ever caught the one."
        ],
        // English
        ENG: [
            "A cat has claws at the end of its paws. A comma is a pause at the end of a clause.",
            "The cat's bowl: one cat. The cats' bowl: a problem.",
            "My favourite tense is the present continuous. I'm sleeping.",
            "I've added a paragraph to your essay. It's mostly the letter J.",
            "Your conclusion could be stronger. I suggest: “Therefore, feed the cat.”"
        ],
        // Foreign Languages
        FL: [
            "I'm fluent in four languages: meow, miao, miaou and miyav.",
            "In every language, the first word I learn is “dinner”.",
            "In German, every noun has a capital letter. The Cat approves.",
            "A false friend looks familiar but means something else. Like the dog.",
            "Practise every day. I have one word, and people come running when I say it."
        ]
    };

    // BAFAL, ECOAL and so on are the courses taught in Albanian.
    const subjectLines = code => {
        const letters = /^[a-z]*/i.exec(String(code || '').trim())[0].toUpperCase();
        return subjects[letters] || subjects[letters.replace(/AL$/, '')] || [];
    };

    // Titles that would not read well in a line, or would fill the bubble, are left out.
    const fits = title => title.length > 2 && title.length <= 45 && !/[$\\]|^welcome\b/i.test(title);
    const pick = list => list[Math.floor(Math.random() * list.length)];

    // The next line for this course (window.currentCourseData, or nothing).
    window.catLine = data => {
        const clean = title => String(title || '').replace(/\s+/g, ' ').trim();
        const title = clean(data?.metadata?.title);
        const modules = (data?.modules || []).filter(m => m.type === 'standard').map(m => clean(m.title)).filter(fits);
        const own = course.filter(line => line.includes('{module}') ? modules.length : fits(title));
        return pick([...general, ...own, ...subjectLines(data?.metadata?.code)])
            .replace('{course}', () => title).replace('{module}', () => pick(modules));
    };
})();
