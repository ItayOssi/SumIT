using System;
using System.Collections;
using System.Collections.Generic;
using System.Globalization;
using System.IO;
using System.Linq;
using System.Text.RegularExpressions;
using System.Text;
using System.Threading.Tasks;
using Microsoft.Web.WebView2.Core;

// The main thing the student gets for each lecture: one PDF with a full, focused summary of the lecture followed by
// its homework, where every question says which part of the summary it uses and how this lecturer expects it solved.
// The AI builds the summary page with the study method; the app prints it to PDF in its own hidden browser and joins
// it with the homework sheets. Both files are saved inside the lecture's folder ("סיכום הרצאה.html" / ".pdf").
partial class HitStudent
{
    // A short digest of a lecture (topics, formulas, methods) that later lectures and the chat read instead of all its files.
    static string DigestRel(int num) { return SumitDir + "/digests/הרצאה " + num + ".md"; }

    string LecturePdfPath(string course, int num)
    {
        return Path.Combine(LectureDir(course, num), SummaryName, SummaryPdfName);
    }

    readonly HashSet<string> summaryRunning = new HashSet<string>();
    readonly Dictionary<string, object> summaryProgress = new Dictionary<string, object>();
    string pdfFailure = "";   // why the last PDF could not be made (plain Hebrew), for the status line

    async void LecturePdf(string course, int num, string title, bool force = false) { await LecturePdfAsync(course, num, title, true, force); }

    string SummaryNotes(string course, int num) { return Str(Dict(LoadMeta(course), "summaryNotes"), num.ToString()); }
    void StartLectureSummary(Dictionary<string, object> message)
    {
        string course = Str(message, "course"); int num = Int(message, "num");
        if (string.IsNullOrWhiteSpace(course) || num < 1 || num > 200 || summaryQueued.Contains(course + "|" + num)) return;
        // An extra summary: its own name and notes, in its own folder; the main summary and its saved notes stay as they are.
        if (message.ContainsKey("extra")) {
            string name = ExtraSummaryName(Str(message, "extra")), extraNotes = Str(message, "notes").Trim();
            if (name.Length == 0) { Toast("תן שם לסיכום הנוסף", true); return; }
            if (extraNotes.Length == 0) { Toast("כתוב על מה הסיכום הנוסף יתמקד", true); return; }
            if (extraNotes.Length > 4000) { Toast("אפשר להוסיף עד 4,000 תווים של הערות", true); return; }
            var _ = ExtraSummaryAsync(course, num, Str(message, "title"), new ExtraSummary { Name = name, Notes = extraNotes });
            return;
        }
        if (message.ContainsKey("notes")) {
            string notes = Str(message, "notes").Trim(); if (notes.Length > 4000) { Toast("אפשר להוסיף עד 4,000 תווים של הערות", true); return; }
            var meta = LoadMeta(course); var all = Dict(meta, "summaryNotes") ?? new Dictionary<string, object>();
            all[num.ToString()] = notes; meta["summaryNotes"] = all; SaveMeta(course, meta);
        }
        LecturePdf(course, num, Str(message, "title"), Bool(message, "force"));
    }

    // An extra summary of a lecture: a name (its folder) and the notes it was made with.
    class ExtraSummary { public string Name; public string Notes; }
    Func<string, int, ExtraSummary, Task<AiResult>> extraWorkOverride; // Offline regression seam.

    // Extra summaries wait in the same line as the main ones (one summary is built at a time).
    async Task<AiResult> ExtraSummaryAsync(string course, int num, string title, ExtraSummary extra)
    {
        string key = course + "|" + num;
        if (summaryRunning.Contains(key)) { Toast("כבר נבנה סיכום להרצאה הזו. אפשר להוסיף סיכום נוסף כשהוא יסתיים", true); return null; }
        summaryQueued.Add(key);
        SectionStatus(course, num, "בתור להכנת הסיכום הנוסף \"" + extra.Name + "\"", true, false);
        await summaryGate.WaitAsync();
        summaryQueued.Remove(key);
        try { return extraWorkOverride != null ? await extraWorkOverride(course, num, extra) : await LecturePdfCoreAsync(course, num, title, true, true, extra); }
        catch (Exception ex) { SectionStatus(course, num, "הסיכום הנוסף לא הושלם; אפשר לנסות שוב: " + Trunc(ex.Message, 120), false, true); return new AiResult { Error = true, Text = ex.Message }; }
        finally { summaryGate.Release(); }
    }

    // Removes one extra summary (its folder). The main summary is never touched here.
    bool DeleteExtraSummary(string course, int num, string name)
    {
        string dir = ExtraSummaryDir(course, num, name);
        if (string.IsNullOrWhiteSpace(name) || ExtraSummaryName(name).Length == 0 || !Directory.Exists(dir) || summaryRunning.Contains(course + "|" + num)) return false;
        try { Directory.Delete(dir, true); } catch { return false; }
        SendSectionLocal(course, num);
        return true;
    }

    // ---------- Progress: a percentage and a rough time left, from how long this course's earlier summaries took ----------

    double EstimatedSummarySeconds(string course)
    {
        var meta = LoadMeta(course);
        string key = Provider == "gemini" ? "summarySecondsGemini" : "summarySeconds";   // Gemini writes slower than Claude: its own history
        var list = meta.ContainsKey(key) ? meta[key] as ArrayList : null;
        if (list == null || list.Count == 0) return Provider == "gemini" ? 1200 : 420;
        return Math.Max(Provider == "gemini" ? 600 : 120, list.Cast<object>().Reverse().Take(3).Select(Convert.ToDouble).Average());
    }

    void RememberSummarySeconds(string course, double seconds)
    {
        var meta = LoadMeta(course);
        string key = Provider == "gemini" ? "summarySecondsGemini" : "summarySeconds";
        var list = (meta.ContainsKey(key) ? meta[key] as ArrayList : null) ?? new ArrayList();
        list.Add((int)seconds);
        while (list.Count > 5) list.RemoveAt(0);
        meta[key] = list;
        SaveMeta(course, meta);
    }

    async Task ProgressTicker(string course, int num, double estimate, DateTime started, Func<string> phase, Func<bool> printing, Func<bool> finished)
    {
        while (!finished())
        {
            double t = (DateTime.UtcNow - started).TotalSeconds;
            // Climbs quickly at first and slows down, so it never reaches 100% before the work is really done.
            double pct = 93 * (1 - Math.Exp(-t / (estimate / 2.3)));
            if (printing()) pct = Math.Max(pct, 95);
            double left = printing() ? 15 : Math.Max(25, estimate - t);
            string elapsed = t > 240 ? " (" + (int)(t / 60) + " דקות)" : "";   // a long write is shown as long, not as "almost there"
            var snapshot = new { pct = (int)Math.Min(99, pct), eta = t > estimate * 1.7 ? -1 : (int)left, text = phase() + elapsed };
            summaryProgress[course + "|" + num] = snapshot;
            Send(new { type = "sectionProgress", course = course, num = num, pct = snapshot.pct, eta = snapshot.eta, text = snapshot.text });
            await Task.Delay(2000);
        }
    }

    // extra builds an extra summary in its own folder (ExtraSummaryDir) instead of the main one.
    async Task<AiResult> LecturePdfCoreAsync(string course, int num, string title, bool open = false, bool force = false, ExtraSummary extra = null)
    {
        string key = "sum|" + course + "|" + num;
        if (aiRuns.ContainsKey(key)) return null;
        if (num < 1 || num > 200) return null;
        string notes = extra != null ? extra.Notes : SummaryNotes(course, num);
        string xdir = extra != null ? ExtraSummaryDir(course, num, extra.Name) : "";
        string pagePath = extra != null ? Path.Combine(xdir, SummaryHtmlName) : StudyPagePath(course, num);
        string pdfPath = extra != null ? Path.Combine(xdir, SummaryPdfName) : LecturePdfPath(course, num);
        if (extra != null) { Directory.CreateDirectory(xdir); File.WriteAllText(Path.Combine(xdir, ExtraFocusName), notes, new UTF8Encoding(false)); }
        string fingerprint = LectureFingerprint(course, num) + title + (notes.Length > 0 ? "\nnotes:" + notes : "");
        string cache = Path.Combine(CourseDir(course), SumitDir, "fingerprints", num + ".txt");
        Directory.CreateDirectory(Path.GetDirectoryName(cache));
        Directory.CreateDirectory(Path.Combine(CourseDir(course), SumitDir, "digests"));
        Directory.CreateDirectory(Path.GetDirectoryName(StudyPagePath(course, num)));
        HideSumit(course);
        if (extra == null && !force && File.Exists(cache) && File.ReadAllText(cache) == fingerprint && File.Exists(StudyPagePath(course, num)))
        {
            SectionStatus(course, num, "הסיכום מעודכן - החומר לא השתנה, אז לא הייתה צורך לעבוד שוב", false, false);
            SendSectionLocal(course, num);
            if (open) Send(new { type = "summaryReady", course = course, num = num, page = StudyPagePath(course, num), pdf = File.Exists(LecturePdfPath(course, num)) ? LecturePdfPath(course, num) : null });   // the student opens it inside the app
            return null;
        }
        if (!AiReadyOrSay(t => SectionStatus(course, num, t, false, true))) return null;
        string dir = LectureDir(course, num);
        string transcript = Path.Combine(dir, RecordingFolder);
        string[] transcriptFiles = Directory.Exists(transcript) ? Directory.GetFiles(transcript, "*" + TranscriptSuffix + ".txt") : new string[0];
        bool hasTranscript = transcriptFiles.Length > 0;
        double transcriptSeconds = 0;
        foreach (string f in transcriptFiles) { try { transcriptSeconds += TranscriptSeconds(File.ReadAllText(f)); } catch { } }
        if (CountFiles(dir) == 0 && !hasTranscript) { SectionStatus(course, num, "אין עדיין חומר להרצאה הזו - הוסף קבצים קודם", false, true); return null; }

        string folder = LectureFolderName(num);
        bool homework = CountFiles(Path.Combine(dir, Exercises)) > 0;
        bool hasSolutions = Directory.Exists(Path.Combine(dir, Exercises)) && Directory.GetFiles(Path.Combine(dir, Exercises), "*", SearchOption.AllDirectories)
            .Any(f => !f.Contains("\\" + PointersFolder + "\\") && Regex.IsMatch(Path.GetFileName(f), "(פתרון|solution|solut|(^|[\\s_.-])sol([\\s_.\\d-]|$))", RegexOptions.IgnoreCase));
        var earlier = Enumerable.Range(1, num - 1).Where(k => File.Exists(Path.Combine(CourseDir(course), DigestRel(k).Replace('/', '\\')))).ToList();
        var noDigest = Enumerable.Range(1, num - 1).Where(k => !earlier.Contains(k) && CountFiles(LectureDir(course, k)) > 0).ToList();
        string prompt = SkillInstruction() + " בנה את חומר הלימוד של הרצאה " + num + " (נושא: \"" + title + "\"). התוצר יודפס ל-PDF אחד שהסטודנט ילמד ממנו.\n"
            + CourseContext(course) + "\n" + StudyLearningPolicy + CompleteQuestionPolicy
            + StudySubjectPolicy + StudyLayoutPolicy
            + (extra != null ? "זה סיכום נוסף של ההרצאה בשם \"" + extra.Name + "\", לצד הסיכום הראשי (\"" + folder + "/" + SummaryName + "/" + SummaryHtmlName + "\"), ובמיקוד שהסטודנט בחר בהערות שלמטה. אל תשנה את הסיכום הראשי ואל תכתוב תקציר. ההערות קובעות מה נכנס ובאיזה פירוט, גם אם זה סוטה מהמבנה הרגיל שלמטה.\n" : "")
            + SummaryScopeInstructions(course, num, extra != null ? notes : null)
            + "החומר מצטבר: השתמש בהרצאות 1 עד " + num + " בלבד ואל תכלול הרצאות מאוחרות."
            + (earlier.Count > 0 ? " לכל הרצאה קודמת יש תקציר קצר: " + string.Join(", ", earlier.Select(k => "\"" + DigestRel(k) + "\"")) + ". קרא אותם קודם (זה חוסך זמן), ופתח קובץ מקור של הרצאה קודמת רק כשחסר פרט לשאלה." : "")
            + (noDigest.Count > 0 ? " להרצאות " + string.Join(", ", noDigest) + " אין עדיין תקציר - הצץ בחומר שלהן רק לפי הצורך." : "")
            + (extra != null ? "\n" : " בסוף כתוב גם תקציר \"" + DigestRel(num) + "\" (עד 60 שורות: הנושאים, כל נוסחה ב-LaTeX אם יש, הגדרות, שיטות פתרון ושמות הסעיפים בדף) לשימוש ההרצאות הבאות.\n")
            + "החומר של ההרצאה: התיקייה \"" + folder + "\"" + (hasTranscript ? ", התמלול \"" + folder + "/" + RecordingFolder + "\"" : "")
            + ", מצגות ומחברת המרצה ב-\"" + folder + "/" + LecturerNotes + "\", והמחברת של הסטודנט ב-\"" + folder + "/" + Notebook + "\" אם יש.\n"
            + (hasTranscript ? "קרא את התמלול. הוסף לסיכום מה שהמרצה אמר בעל פה ולא כתוב במצגות (הסברים, דגשים, דוגמאות, מה שאמר שיהיה במבחן), וסמן כל נקודה כזו ב-<span class=\"from-lecture\">מהשיעור</span> בתחילתה. אם התמלול קצר או לא מוסיף דבר, אל תמציא נקודות כאלה.\n" : "")
            + "כתוב את דף הלימוד \"" + (extra != null ? folder + "/" + SummaryName + "/" + ExtraSummaries + "/" + extra.Name : folder + "/" + SummaryName) + "/" + SummaryHtmlName + "\" לפי הסקיל (אל תיצור קבצים אחרים בתיקיית הסיכום), ובו:\n"
            + "0. בראש הדף: משפט הפתיחה, ואז מה חובה לדעת מההרצאה ומה אפשר לדלג עליו, לפי מה ששיעורי הבית והמבחנים בודקים.\n"
            + "1. החומר של ההרצאה: כל נושא שנלמד, מוסבר היטב ובקצרה, עם הדוגמה של המרצה כשהיא מלמדת את השיטה, כרטיסי נוסחאות רק בקורס כמותי, ומה שהמצגות לא מסבירות בתוך הסעיף שלו. בלי לסכם אוטומטית כל שקף ובלי לשכפל דוגמאות.\n"
            + (homework
                ? "2. שיעורי הבית של ההרצאה (בתיקייה \"" + folder + "/" + Exercises + "\"): לכל שאלה - לאיזה חלק בסיכום היא קשורה (כתוב את מספר ושם הסעיף במפורש, לא רק קישור), איך לגשת אליה צעד אחר צעד, פתרון מלא ומוסבר בתוך details נפתח, ואיך המרצה מצפה שיענו עליה (שלבים, סימונים, רמת פירוט) לפי הפתרונות שלו לשיעורי בית ולמבחנים קודמים. אם בהרצאה (בתמלול, במצגות או בהערות המרצה) נאמר לא לעשות שאלה או מטלה מסוימת, או שהיא דורשת חומר שעוד לא נלמד עד הרצאה זו, אל תפתור אותה כאן: בתחילת קטע שיעורי הבית בלבד (לא בסקירה ולא בראש הדף) כתוב תיבה אחת <div class=\"notyet\"> עם מספרי השאלות והסיבה (למשל \"שאלה 3: לא לעשות עדיין, המרצה אמרה שהיא שייכת להרצאה הבאה\"), ובכל סעיף של שאלה כזו תן רק רמז קצר בתוך details עם class=\"q notyet\". אל תכתוב על זה דבר בסקירה. בתקציר של ההרצאה כתוב שורה \"נדחו: שאלה N מקובץ X\" לכל שאלה כזו, ואם בתקצירי הרצאות קודמות יש שורת \"נדחו\" והשאלות האלה מתאימות לחומר של הרצאה זו, כלול אותן כאן עם פתרון מלא וציין שהן משיעורי הבית של הרצאה אחרת. אל תניח בלי ראיה: סמן רק מה שנאמר בפועל או שבאמת חסר לו חומר. סדר את שיעורי הבית לפי שאלות: כל סעיף (א, ב, ...) ב-details משלו שכותרתו מתחילה ב-\"שאלה N\" (למשל \"שאלה 1(א)\"), וכל שלב בפתרון בשורה נפרדת ועם רווח, לא גוש טקסט אחד. אם שאלה בשיעורי הבית מבקשת לשרטט, לצייר גרף, דיאגרמה או מעגל, התשובה בסיכום חייבת לכלול את השרטוט עצמו (SVG בתוך הדף, עם תוויות ברורות) ולא רק תיאור במילים. "
                  + (hasSolutions
                      ? "בתיקיית שיעורי הבית יש גם פתרונות רשמיים של המרצה או המתרגל (קבצים עם \"פתרון\" או Sol בשם): הם מקור האמת. התאם אליהם כל פתרון שאתה כותב, ואם מצאת טעות בפתרון הרשמי - ציין זאת במפורש. "
                      : "לא זוהו קבצי פתרונות לפי השם. אם בתיקיית שיעורי הבית יש בכל זאת קבצים שהם פתרונות של המרצה או המתרגל (גם בלי המילה פתרון בשם), הם מקור האמת והתאם אליהם. אחרת פתור בזהירות, בדוק כל שלב פעמיים, וסמן ליד כל פתרון שהוא לא אומת מול פתרון רשמי. ")
                  + (extra != null ? "\n" : "צור גם את קבצי ה-PDF עם המפנים ב-\"" + folder + "/" + Exercises + "/" + PointersFolder + "\".\n")
                : "2. אין עדיין שיעורי בית להרצאה הזו - במקום החלק \"שימוש בתרגילים\" תן 2-3 שאלות תרגול בסגנון של המרצה (מהמבחנים הקודמים, אם יש).\n")
            + "כתוב תמציתי: בלי הערות מנהליות, חזרות, הסברים על איך נבנה הסיכום או ציטוטים מיותרים. כל שורה צריכה לעזור ללמוד. את שם המרצה ופרטי הקורס אפשר להזכיר פעם אחת בלבד.\n"
            + "עברית, אנגלית, מספרים ונוסחאות מופיעים יחד בדף: כל נוסחה ב-KaTeX, וטקסט באנגלית בתוך משפט בעברית נשאר קריא ובסדר הנכון.\n"
            + "אם קיים לצד דף הסיכום קובץ עם סיומת .interrupted, זו טיוטה שנעצרה: אפשר להיעזר בחלקים התקינים שלה אך יש להשלים ולבדוק לפני שמירה.\n"
            + "לפני שמירה בדוק עקביות: מספרי השאלות שנדחו בתיבת ההנחיות חייבים להתאים בדיוק לסעיפים שסומנו notyet. אל תסמן שאלה שנדרשה לביצוע כנדחית רק מפני שהוזכרה באותה תיבה. הוסף data-deferred-questions עם רשימת מספרים מופרדת בפסיקים לתיבת דחייה של שאלות שלמות; עבור סעיף בלבד סמן רק את ה-details המתאים.\n"
            + "בגרפים: השאר את הקואורדינטות והמספרים משמאל לימין. הסברים בעברית ותוויות ארוכות יופיעו במקרא HTML מתחת לגרף עם סימוני מספרים בגרף, לא כטקסט צפוף על הצירים. ודא שאין חפיפה, חיתוך או טקסט מחוץ ל-viewBox.\n"
            + "הדף יודפס, אז כל טקסט חשוב צריך להיות כתוב בדף עצמו (לא רק בתוך קישור או אנימציה)." + WorkAlone;

        summaryRunning.Add(course + "|" + num);
        var started = DateTime.UtcNow;
        string phaseText = "מתחיל...";
        bool printing = false, finished = false;
        var ticker = ProgressTicker(course, num, EstimatedSummarySeconds(course), started, () => phaseText, () => printing, () => finished);
        AiResult result = null;
        string pdf = null, warning = "";
        try
        {
            result = await CourseTask(key, course, s => { phaseText = s; SectionStatus(course, num, s, true, false); }, prompt);
            if (extra != null && !result.Error && File.Exists(pagePath))
            {
                printing = true; phaseText = "מכין את קובץ ה-PDF...";
                SectionStatus(course, num, phaseText, true, false);
                pdf = await BuildLecturePdf(course, num, pagePath, pdfPath); warning = pdfFailure;
            }
            else if (!result.Error && File.Exists(StudyPagePath(course, num)))
            {
                var authorMeta = LoadMeta(course);
                var writers = Dict(authorMeta, "summaryWriters") ?? new Dictionary<string, object>();
                writers[num.ToString()] = result.Provider ?? Provider; authorMeta["summaryWriters"] = writers;
                var sources = Dict(authorMeta, "summarySources") ?? new Dictionary<string, object>();
                sources[num.ToString()] = SummarySources(result.Touched, File.ReadAllText(StudyPagePath(course, num), Encoding.UTF8), transcriptSeconds);
                authorMeta["summarySources"] = sources; SaveMeta(course, authorMeta);
                // A second AI (Gemini / ChatGPT) reads the homework solutions like a strict reviewer, if one is connected.
                if (HelperOrder().Count > 0)
                {
                    phaseText = "AI נוסף בודק את הפתרונות...";
                    SectionStatus(course, num, phaseText, true, false);
                    try { string note = await SecondOpinion(course, num, result.Provider); if (note != null) SectionStatus(course, num, note, true, false); } catch (Exception ex) { SectionStatus(course, num, "הביקורת לא הושלמה: " + Trunc(ex.Message, 100), true, false); RememberReview(course, num, "failed", "הביקורת לא הושלמה: " + Trunc(ex.Message, 100)); }
                }
                else RememberReview(course, num, "skipped", "אין AI נוסף מחובר (ChatGPT או Gemini) שיבדוק את הסיכום");
                result = await EnsureCompleteQuestions(key, course, num, result, s => { phaseText = s; SectionStatus(course, num, s, true, false); });
                if (!result.Error) {
                    printing = true; phaseText = "מכין את קובץ ה-PDF...";
                    SectionStatus(course, num, phaseText, true, false);
                    pdf = await BuildLecturePdf(course, num); warning = pdfFailure;
                }
            }
        }
        finally { finished = true; summaryRunning.Remove(course + "|" + num); }
        await ticker;
        summaryProgress.Remove(course + "|" + num);
        HideSumit(course);
        if (!result.Error) RememberSummarySeconds(course, (DateTime.UtcNow - started).TotalSeconds);
        Send(new { type = "sectionProgress", course = course, num = num, pct = 100, eta = 0, text = "" });

        bool pageReady = File.Exists(pagePath);
        string status = result.Error ? "נכשל: " + Trunc(result.Text, 160)
            : extra != null && pageReady ? "הסיכום הנוסף \"" + extra.Name + "\" מוכן ✨" + (pdf != null ? "" : " (בלי PDF: " + warning + ")")
            : pdf != null && warning.Length == 0 ? "הסיכום של ההרצאה מוכן ✨"
            : pdf != null ? "הסיכום מוכן ✨ (" + warning + ")"
            : pageReady ? "הסיכום מוכן, אבל קובץ ה-PDF לא נוצר (" + warning + "). אפשר לפתוח את הסיכום, ולנסות שוב אחר כך."
            : "הסתיים בלי סיכום - נסה שוב";
        string sourcesNote = extra == null && pageReady && !result.Error ? SourcesNote(Dict(Dict(LoadMeta(course), "summarySources"), num.ToString())) : "";
        SectionStatus(course, num, status + (sourcesNote.Length > 0 ? " · " + sourcesNote : ""), false, result.Error || !pageReady);
        SendSectionLocal(course, num);
        if (extra != null && pageReady && !result.Error)
        {
            Notify("הסיכום הנוסף \"" + extra.Name + "\" של הרצאה " + num + " מוכן", course);
            if (open) Send(new { type = "summaryReady", course = course, num = num, page = pagePath, pdf = pdf, title = extra.Name });
        }
        else if (pageReady && !result.Error)
        {
            File.WriteAllText(cache, fingerprint);
            Notify("הסיכום של הרצאה " + num + " מוכן", course);
            if (open) Send(new { type = "summaryReady", course = course, num = num, page = StudyPagePath(course, num), pdf = pdf });   // not opened in a browser: the student opens the interactive version inside the app
        }
        return result;
    }

    // What a summary was built from: whether the AI opened the transcript (a tool call named it), the files it opened,
    // and how many points it marked as said only in the lecture. known=false when the AI reports no tool calls (ChatGPT),
    // and then nothing is claimed either way.
    static Dictionary<string, object> SummarySources(List<string> touched, string html, double transcriptSeconds)
    {
        var named = touched ?? new List<string>();
        var files = named.Where(t => !Regex.IsMatch(t, @"[\n|*]") && Regex.IsMatch(t, @"\.[A-Za-z0-9]{1,5}$"))
            .Select(t => Path.GetFileName(t.Replace('\\', '/').Replace('/', Path.DirectorySeparatorChar))).Distinct().Take(20).ToList();
        return new Dictionary<string, object>
        {
            { "known", named.Count > 0 },
            { "transcriptRead", named.Any(t => t.Contains(TranscriptSuffix)) },
            { "transcriptSeconds", transcriptSeconds },
            { "fromLecture", Regex.Matches(html ?? "", @"class=[""'][^""']*\bfrom-lecture\b").Count },
            { "files", files },
        };
    }

    // One line for the student: what the recording gave this summary.
    static string SourcesNote(Dictionary<string, object> src)
    {
        double seconds = 0;
        if (src != null && src.ContainsKey("transcriptSeconds")) double.TryParse(Convert.ToString(src["transcriptSeconds"], CultureInfo.InvariantCulture), NumberStyles.Float, CultureInfo.InvariantCulture, out seconds);
        if (src == null || !Bool(src, "known") || !(seconds > 0)) return "";
        if (!Bool(src, "transcriptRead")) return "שים לב: ה-AI לא פתח את התמלול בסיכום הזה";
        int marks = Int(src, "fromLecture");
        return "התמלול נקרא (" + RecordingLength(seconds) + ")" + (marks > 0 ? " · " + marks + " נקודות מהשיעור שלא במצגות" : " · לא נמצא בו דבר שלא במצגות");
    }

    // Study page (+ the homework sheets) -> one PDF. Returns its path, or null (and says why in pdfFailure).
    async Task<string> BuildLecturePdf(string course, int num, string page = null, string outPdf = null)
    {
        await printGate.WaitAsync();
        try { return await BuildLecturePdfCore(course, num, page, outPdf); } finally { printGate.Release(); }
    }
    async Task<string> BuildLecturePdfCore(string course, int num, string page = null, string outPdf = null)
    {
        pdfFailure = "";
        page = page ?? StudyPagePath(course, num);
        outPdf = outPdf ?? LecturePdfPath(course, num);
        string work = Path.Combine(Path.GetTempPath(), "SumIT-pdf-" + Guid.NewGuid().ToString("N"));
        Directory.CreateDirectory(work);
        // A printable copy next to the original (so relative links still work): every card open, no buttons.
        string printable = Path.Combine(Path.GetDirectoryName(page), ".print-" + num + ".html");
        try
        {
            PrepareStudyPage(page);
            string html = File.ReadAllText(page, Encoding.UTF8);
            const string extra = "<style>@media print{details>summary .chev,button,input[type=checkbox],.no-print{display:none!important}"
                + "details,.card,.fx{break-inside:avoid-page} h2{break-after:avoid} body{background:#fff}}</style>"
                + "<script>addEventListener('DOMContentLoaded',function(){document.querySelectorAll('details').forEach(function(d){d.open=true})})</script>";
            int head = html.IndexOf("</head>", StringComparison.OrdinalIgnoreCase);
            html = head >= 0 ? html.Insert(head, extra) : extra + html;
            File.WriteAllText(printable, html, new UTF8Encoding(false));

            string summary = Path.Combine(work, "summary.pdf");
            if (!await PrintHtmlToPdf(printable, summary)) return null;

            // The summary first, then each homework sheet (with pointers when there are, the original otherwise).
            string exercises = Path.Combine(LectureDir(course, num), Exercises);
            string pointers = Path.Combine(exercises, PointersFolder);
            var sheets = Directory.Exists(pointers) ? Directory.GetFiles(pointers, "*.pdf").OrderBy(f => f).ToList() : new List<string>();
            if (sheets.Count == 0 && Directory.Exists(exercises)) sheets = Directory.GetFiles(exercises, "*.pdf").OrderBy(f => f).ToList();
            Directory.CreateDirectory(Path.GetDirectoryName(outPdf));
            if (sheets.Count > 0)
            {
                var parts = new List<string> { "סיכום הרצאה " + num, summary };
                foreach (string s in sheets) { parts.Add("שיעורי בית: " + Path.GetFileNameWithoutExtension(s).Replace(" - מפנים", "")); parts.Add(s); }
                string script = Path.Combine(work, "merge.py");
                File.WriteAllText(script, MergeScript, new UTF8Encoding(false));
                if (await EnsurePython(s => { }))
                {
                    var r = await Exec("py", "-3 -I " + Q(script) + " " + Q(outPdf) + " " + string.Join(" ", parts.Select(Q)), null, 180000,
                        new Dictionary<string, string> { { "PYTHONIOENCODING", "utf-8" }, { "PYTHONUTF8", "1" } });
                    if (r.Item1 == 0 && File.Exists(outPdf)) return outPdf;
                    pdfFailure = "דפי התרגיל לא צורפו לקובץ, והם נמצאים בתיקיית התרגילים";
                }
                else pdfFailure = "דפי התרגיל לא צורפו כי חסר Python במחשב, והם נמצאים בתיקיית התרגילים";
            }
            // No homework sheets (or they could not be joined): the summary on its own is still the lecture's PDF.
            File.Copy(summary, outPdf, true);
            return outPdf;
        }
        catch (Exception ex) { pdfFailure = ex.Message; return null; }
        finally
        {
            try { File.Delete(printable); } catch { }
            try { Directory.Delete(work, true); } catch { }
            if (pdfFailure.Length > 0 && !File.Exists(outPdf))
                try { File.WriteAllText(Path.Combine(CourseDir(course), SumitDir, "pdf-error-" + num + ".txt"), DateTime.Now + "\r\n" + pdfFailure, Encoding.UTF8); } catch { }
        }
    }

    // Prints an HTML file to PDF in the app's own hidden browser (no Edge, no Python, and the same engine as the app).
    async Task<bool> PrintHtmlToPdf(string htmlPath, string pdfPath)
    {
        var core = printView != null ? printView.CoreWebView2 : null;
        if (core == null || env == null) { pdfFailure = "הדפדפן הפנימי של האפליקציה לא זמין"; return false; }
        var loaded = new TaskCompletionSource<bool>();
        EventHandler<CoreWebView2NavigationCompletedEventArgs> onDone = (s, e) => loaded.TrySetResult(e.IsSuccess);
        core.NavigationCompleted += onDone;
        try
        {
            try { core.Profile.PreferredColorScheme = Bool(settings, "pdfDark") ? CoreWebView2PreferredColorScheme.Dark : CoreWebView2PreferredColorScheme.Light; } catch { }   // the PDF is light unless the student chose dark
            core.Navigate(new Uri(htmlPath).AbsoluteUri);
            if (await Task.WhenAny(loaded.Task, Task.Delay(60000)) != loaded.Task || !loaded.Task.Result) { pdfFailure = "דף הסיכום לא נטען"; return false; }
            // Wait for the local math renderer and fonts before printing.
            for (int i = 0; i < 24; i++)
            {
                string ready = await core.ExecuteScriptAsync("(document.readyState==='complete'&&document.fonts&&document.fonts.status==='loaded'&&document.documentElement.dataset.sumitMath==='ready')?'1':'0'");
                if (ready == "\"1\"" && i >= 4) break;
                await Task.Delay(500);
            }
            var ps = env.CreatePrintSettings();
            ps.ShouldPrintBackgrounds = true; ps.ShouldPrintHeaderAndFooter = false;
            ps.PageWidth = 8.27; ps.PageHeight = 11.69;
            ps.MarginTop = ps.MarginBottom = ps.MarginLeft = ps.MarginRight = 0.4;
            bool ok = await core.PrintToPdfAsync(pdfPath, ps);
            if (!ok || !File.Exists(pdfPath)) { pdfFailure = "ההדפסה ל-PDF נכשלה"; return false; }
            return true;
        }
        catch (Exception ex) { pdfFailure = ex.Message; return false; }
        finally { core.NavigationCompleted -= onDone; try { core.Navigate("about:blank"); } catch { } }
    }

    // Joins PDFs into one, with a bookmark per part. Arguments: out.pdf, then pairs of (bookmark title, file).
    const string MergeScript = @"import sys, pymupdf
out, rest = sys.argv[1], sys.argv[2:]
doc, toc = pymupdf.open(), []
for title, path in zip(rest[0::2], rest[1::2]):
    try:
        src = pymupdf.open(path)
    except Exception:
        continue
    toc.append([1, title, doc.page_count + 1])
    doc.insert_pdf(src)
if doc.page_count == 0:
    sys.exit(1)
doc.set_toc(toc)
doc.save(out, garbage=3, deflate=True)
";
}
