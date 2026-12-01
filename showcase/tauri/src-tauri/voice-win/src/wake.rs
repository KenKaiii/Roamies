// The wake phrase, "Hey Roamies": a port of WakeWord in voice/main.swift (keep the two in step). A greeting, then the
// name, at the start of something said (the text's start or after a sentence end). Near-misses the recogniser writes
// count too ("Romies", "Roamie's", "Roomies"). The name can be the user's own ("Hey Jarvis"); the greeting stays, so
// the name alone in a sentence never wakes it.

const GREETINGS: [&str; 5] = ["hey", "hi", "hay", "heya", "hiya"];
// Normal also takes these as the greeting ("Okay Jarvis", "Hello Roamies"); Easy adds what the recogniser writes for a
// quick "Hey" ("A Jarvis") and a casual "Yo".
const MORE_GREETINGS: [&str; 3] = ["hello", "okay", "ok"];
const EASY_GREETINGS: [&str; 3] = ["a", "yo", "hej"];
const DEFAULT_NAMES: [&str; 2] = ["roamies", "roamie"];

/// How easily the phrase wakes Roamies (the panel's Wake word sensitivity, sidecar/wakename.mjs). Strict: "Hey" or "Hi"
/// and the name as heard, said first. Normal: the rules this always had, plus "Hello" and "Okay". Easy: the name alone
/// at the start ("Jarvis, open Mail"), sound-alike mishearings ("Charvis"), more greetings, and the phrase after a few
/// stray words. Easier also wakes by mistake more often.
#[derive(Clone, Copy, PartialEq, Eq, Debug, Default)]
pub enum Level {
    Strict,
    #[default]
    Normal,
    Easy,
}

impl Level {
    pub fn parse(s: &str) -> Level {
        match s {
            "strict" => Level::Strict,
            "easy" => Level::Easy,
            _ => Level::Normal,
        }
    }
}

pub struct WakeWord {
    names: Vec<String>,
    /// The chosen name ("Jarvis"); None for Roamies.
    custom: Option<String>,
    level: Level,
}

impl Default for WakeWord {
    fn default() -> Self {
        WakeWord { names: DEFAULT_NAMES.map(String::from).to_vec(), custom: None, level: Level::Normal }
    }
}

/// Letters that sound alike at the start of a name, so Easy takes "Charvis" or "Gervis" for Jarvis.
const SOUNDS: [&str; 6] = ["jgc", "ckq", "szc", "fv", "td", "bp"];
fn sounds_alike(a: char, b: char) -> bool {
    a == b || SOUNDS.iter().any(|g| g.contains(a) && g.contains(b))
}

/// A word of the text, lowercased without apostrophes ("Roamie's" -> "roamies"), and where it sits (byte offsets).
pub struct Token {
    pub word: String,
    pub start: usize,
    pub end: usize,
}

pub struct Scan {
    pub rest: Option<String>,
    pub distance: Option<usize>,
}

impl WakeWord {
    pub fn custom(&self) -> Option<&str> {
        self.custom.as_deref()
    }

    pub fn level(&self) -> Level {
        self.level
    }

    pub fn set_level(&mut self, level: Level) {
        self.level = level;
    }

    fn greeting(&self, w: &str) -> bool {
        match self.level {
            Level::Strict => w == "hey" || w == "hi",
            Level::Normal => GREETINGS.contains(&w) || MORE_GREETINGS.contains(&w),
            Level::Easy => GREETINGS.contains(&w) || MORE_GREETINGS.contains(&w) || EASY_GREETINGS.contains(&w),
        }
    }

    /// Sets the name after the greeting; None, "" or Roamies goes back to Roamies. Letters only, 4 to 20 of them (the
    /// rule in sidecar/wakename.mjs); anything else is refused (returns false) and the name stays as it was.
    pub fn set_name(&mut self, raw: Option<&str>) -> bool {
        let w: String = raw.unwrap_or("").to_lowercase().chars().filter(|c| c.is_alphabetic()).collect();
        if w.is_empty() || DEFAULT_NAMES.contains(&w.as_str()) {
            *self = WakeWord { level: self.level, ..WakeWord::default() };
            return true;
        }
        let n = w.chars().count();
        if !(4..=20).contains(&n) {
            return false;
        }
        let mut cs = w.chars();
        self.custom = cs.next().map(|f| f.to_uppercase().chain(cs).collect());
        self.names = vec![w];
        true
    }

    /// Whether a heard word (within the allowed edits) is shaped like the name. Roamies keeps its own tuned rule.
    fn plausible(&self, heard: &str) -> bool {
        match (&self.custom, self.names.first()) {
            (Some(_), Some(n)) => {
                let (h, f) = (heard.chars().next(), n.chars().next());
                let first = if self.level == Level::Easy { h.zip(f).is_some_and(|(h, f)| sounds_alike(h, f)) } else { h == f };
                first && heard.chars().count() + 1 >= n.chars().count()
            }
            _ => heard.starts_with('r') && heard.contains('m') && heard.chars().count() >= 5,
        }
    }

    /// Edits allowed for the next word (one fewer for two words joined). A short name of the user's own must be heard
    /// exactly ("Nova" mustn't take "Nora"); 6 or 7 letters allow one edit, longer ones two.
    /// Strict allows one fewer (never below none), Easy one more.
    fn allowed_edits(&self) -> i64 {
        let normal = if self.custom.is_none() {
            2
        } else {
            let n = self.names.first().map_or(0, |n| n.chars().count());
            if n >= 8 {
                2
            } else if n >= 6 {
                1
            } else {
                0
            }
        };
        match self.level {
            Level::Strict => (normal - 1).max(0),
            Level::Normal => normal,
            Level::Easy => normal + 1,
        }
    }

    /// How many stray words ("um", "okay", a cough heard as "the") may come before the greeting.
    fn strays(&self) -> usize {
        match self.level {
            Level::Strict => 0,
            Level::Normal => 2,
            Level::Easy => 4,
        }
    }

    /// What was said after the phrase ("" if nothing yet), or None when the phrase isn't there.
    pub fn match_rest(&self, text: &str) -> Option<String> {
        self.scan(text).rest
    }

    /// The match, plus the closest name's edit distance after a greeting (None if no greeting).
    pub fn scan(&self, text: &str) -> Scan {
        let words = tokens(text);
        let mut closest: Option<usize> = None;
        for i in 0..words.len().saturating_sub(1) {
            let w = &words[i];
            if !self.greeting(&w.word) {
                continue;
            }
            let before = &text[if i == 0 { 0 } else { words[i - 1].end }..w.start];
            // A few stray words may come first (strays); live text rarely has a full stop.
            let at_start = i <= self.strays() || before.contains(['.', '?', '!']);
            // Only spaces or a comma between greeting and name ("Hey, Roamies").
            if !text[w.end..words[i + 1].start].chars().all(|c| c == ' ' || c == ',') {
                continue;
            }
            let mut candidates = vec![(words[i + 1].word.clone(), words[i + 1].end, self.allowed_edits())];
            // Split in two ("Roam ies"): joined, it must be a closer match.
            if i + 2 < words.len() {
                candidates.push((words[i + 1].word.clone() + &words[i + 2].word, words[i + 2].end, self.allowed_edits() - 1));
            }
            for (name, end, allowed) in candidates {
                let d = self.distance(&name);
                closest = Some(closest.map_or(d, |c| c.min(d)));
                if (d as i64) <= allowed && self.plausible(&name) && at_start {
                    let rest = text[end..].trim_start_matches(|c: char| !c.is_alphanumeric());
                    return Scan { rest: Some(rest.trim().to_string()), distance: Some(d) };
                }
            }
        }
        // Easy: the name on its own, first thing said ("Jarvis, open Mail"), heard as closely as Normal asks of it after
        // a greeting. Not after other words, so talking about Jarvis doesn't wake it.
        if self.level == Level::Easy {
            if let Some(w) = words.first() {
                let normal = WakeWord { names: self.names.clone(), custom: self.custom.clone(), level: Level::Normal };
                let d = normal.distance(&w.word);
                if (d as i64) <= normal.allowed_edits() && normal.plausible(&w.word) {
                    let rest = text[w.end..].trim_start_matches(|c: char| !c.is_alphanumeric());
                    return Scan { rest: Some(rest.trim().to_string()), distance: Some(d) };
                }
            }
        }
        Scan { rest: None, distance: closest }
    }

    fn distance(&self, word: &str) -> usize {
        self.names.iter().map(|n| edits(word, n)).min().unwrap_or(usize::MAX)
    }
}

/// What follows the first n words of the text: the wake phrase as first heard, once a later reading of it no longer
/// matches ("Hey Romies" revised to "Hey Romy is"), so it still isn't sent as part of the request.
pub fn dropping(n: usize, text: &str) -> String {
    if n == 0 {
        return text.to_string();
    }
    let words = tokens(text);
    match words.get(n) {
        Some(w) => text[w.start..].trim().to_string(),
        None => String::new(),
    }
}

pub fn tokens(text: &str) -> Vec<Token> {
    let mut out = Vec::new();
    let mut start: Option<usize> = None;
    let push = |s: usize, e: usize, out: &mut Vec<Token>| {
        let w: String = text[s..e].to_lowercase().chars().filter(|&c| c != '\'' && c != '\u{2019}').collect();
        if !w.is_empty() {
            out.push(Token { word: w, start: s, end: e });
        }
    };
    for (i, c) in text.char_indices() {
        let in_word = c.is_alphanumeric() || ((c == '\'' || c == '\u{2019}') && start.is_some());
        if in_word {
            start.get_or_insert(i);
        } else if let Some(s) = start.take() {
            push(s, i, &mut out);
        }
    }
    if let Some(s) = start {
        push(s, text.len(), &mut out);
    }
    out
}

fn edits(a: &str, b: &str) -> usize {
    let a: Vec<char> = a.chars().collect();
    let b: Vec<char> = b.chars().collect();
    if a.is_empty() || b.is_empty() {
        return a.len().max(b.len());
    }
    let mut prev: Vec<usize> = (0..=b.len()).collect();
    let mut cur = prev.clone();
    for i in 1..=a.len() {
        cur[0] = i;
        for j in 1..=b.len() {
            cur[j] = (prev[j] + 1).min(cur[j - 1] + 1).min(prev[j - 1] + usize::from(a[i - 1] != b[j - 1]));
        }
        std::mem::swap(&mut prev, &mut cur);
    }
    prev[b.len()]
}

#[cfg(test)]
mod tests {
    use super::*;

    // The cases from `voice --test-wake` (voice/main.swift).
    fn check(w: &WakeWord, text: &str, want: Option<&str>) {
        assert_eq!(w.match_rest(text).as_deref(), want, "{text:?}");
    }

    #[test]
    fn the_phrase_and_its_near_misses() {
        let w = WakeWord::default();
        for (text, want) in [
            ("Hey Roamies", Some("")),
            ("Hey Roamies, open Safari.", Some("open Safari.")),
            ("hey roamies open safari", Some("open safari")),
            ("Hey, Roamies.", Some("")),
            ("Hi Roamies what time is it?", Some("what time is it?")),
            ("Hey Romies", Some("")),
            ("Hey Roamie's, open Notes", Some("open Notes")),
            ("Hey Roamie", Some("")),
            ("Hey Roomies, play some music", Some("play some music")),
            ("Hey Romi's", Some("")),
            ("Hey, Romees.", Some("")),
            ("Hey Romy's", None),
            ("Hey roam ies, hello", Some("hello")),
            ("That's it. Hey Roamies, open Mail", Some("open Mail")),
            ("HEY ROAMIES! What's on today?", Some("What's on today?")),
            ("Hey Roamies\u{2019} open notes", Some("open notes")),
            ("Hey Ronnie", None),
            ("Hey Robbie, come here", None),
            ("Hey Rome", None),
            ("Hey rooms", None),
            ("Hey ramen", None),
            ("Hey Remy", None),
            ("Hey rhymes", None),
            ("Hey room is ready", None),
            ("Roamies is great", None),
            ("I told him hey Roamies", None),
            ("Um hey Roamies, open Mail", Some("open Mail")),
            ("Okay, hi Roamies", Some("")),
            ("The hey Romies what time is it", Some("what time is it")),
            ("So I said hey Roamies", None),
            ("Hey there", None),
            ("Hey", None),
            ("Hey. Roamies", None),
            ("", None),
        ] {
            check(&w, text, want);
        }
    }

    #[test]
    fn dropping_takes_the_first_words_off() {
        assert_eq!(dropping(2, "Hey Romy's, what time is it?"), "what time is it?");
        assert_eq!(dropping(2, "Hey Romy's"), "");
        assert_eq!(dropping(3, "Um hey Romy's open Mail"), "open Mail");
        assert_eq!(dropping(0, "open Mail"), "open Mail");
    }

    #[test]
    fn a_name_of_the_users_own() {
        let mut w = WakeWord::default();
        assert!(!w.set_name(Some("Bob")));
        assert!(!w.set_name(Some("a really very long name for this")));
        assert!(w.set_name(Some("Jarvis")));
        assert_eq!(w.custom(), Some("Jarvis"));
        for (text, want) in [
            ("Hey Jarvis", Some("")),
            ("Hey Jarvis, open Safari.", Some("open Safari.")),
            ("hi jarvis what time is it", Some("what time is it")),
            ("Hey Jervis, open Notes", Some("open Notes")),
            ("Hey Jar vis, hello", Some("hello")),
            ("Hey Travis", None),
            ("Hey Service", None),
            ("Hey Roamies", None),
            ("Jarvis is great", None),
            ("I told him hey Jarvis", None),
        ] {
            check(&w, text, want);
        }
        assert!(w.set_name(Some("Nova")));
        check(&w, "Hey Nova, play music", Some("play music"));
        check(&w, "Hey Nora", None);
        assert!(w.set_name(Some("")));
        assert_eq!(w.custom(), None);
        check(&w, "Hey Roamies, open Mail", Some("open Mail"));
        check(&w, "Hey Jarvis", None);
        assert!(w.set_name(None));
    }

    #[test]
    fn normal_takes_a_few_more_greetings() {
        let w = WakeWord::default();
        check(&w, "Okay Roamies, open Mail", Some("open Mail"));
        check(&w, "Hello Roamies", Some(""));
        check(&w, "A Roamies", None);
        check(&w, "Roamies, open Mail", None);
    }

    #[test]
    fn strict_wants_the_phrase_first_and_as_said() {
        let mut w = WakeWord::default();
        w.set_level(Level::Strict);
        check(&w, "Hey Roamies, open Mail", Some("open Mail"));
        check(&w, "Hey Romies", Some(""));
        check(&w, "Hey Roomies", Some(""));
        check(&w, "Hey Romis", None); // two letters off
        check(&w, "Um hey Roamies", None);
        check(&w, "Okay Roamies", None);
        check(&w, "That's it. Hey Roamies, open Mail", Some("open Mail"));
        assert!(w.set_name(Some("Jarvis")));
        assert_eq!(w.level(), Level::Strict, "a new name keeps the sensitivity");
        check(&w, "Hey Jarvis", Some(""));
        check(&w, "Hey Jervis", None);
        assert!(w.set_name(None));
        assert_eq!(w.level(), Level::Strict);
    }

    #[test]
    fn easy_wakes_on_much_more() {
        let mut w = WakeWord::default();
        w.set_level(Level::Easy);
        assert!(w.set_name(Some("Jarvis")));
        for (text, want) in [
            ("Hey Jarvis", Some("")),
            ("Jarvis, open Mail", Some("open Mail")),
            ("Jarvis what time is it", Some("what time is it")),
            ("Jervis, open Notes", Some("open Notes")),
            ("A Jarvis, open Mail", Some("open Mail")),
            ("Yo Jarvis", Some("")),
            ("Okay Jarvis what's up", Some("what's up")),
            ("Hey Charvis", Some("")),
            ("Hey Javis, hello", Some("hello")),
            ("Hey Gervis", Some("")),
            ("So um yeah okay hey Jarvis", Some("")),
            ("Hey Service", None),
            ("Hey Roamies", None),
            ("I was talking to Jarvis", None),
            ("The weather is nice", None),
            ("Hey there", None),
            ("", None),
        ] {
            check(&w, text, want);
        }
        assert!(w.set_name(None));
        for (text, want) in [
            ("Roamies, open Mail", Some("open Mail")),
            ("Hey Romy's", Some("")),
            ("Hey Roamies", Some("")),
            ("Romies what time is it", Some("what time is it")),
            ("Hey Robbie", None),
            ("Rooms are ready", None),
        ] {
            check(&w, text, want);
        }
        assert!(w.set_name(Some("Nova")));
        check(&w, "Nova, play music", Some("play music"));
        check(&w, "Hey Nora", Some("")); // the price of Easy: one letter off counts after a greeting
        check(&w, "Nora, play music", None); // but not for the name alone
    }

    #[test]
    fn levels_from_settings() {
        assert_eq!(Level::parse("strict"), Level::Strict);
        assert_eq!(Level::parse("easy"), Level::Easy);
        assert_eq!(Level::parse("normal"), Level::Normal);
        assert_eq!(Level::parse(""), Level::Normal);
    }
}
