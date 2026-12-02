using System;
using System.Collections.Generic;
using System.IO;
using System.Linq;
using System.Windows.Forms;
class RegressionTests
{
    [STAThread] static void Main() { HitStudent.RunOfflineRegressionTests(); }
}
partial class HitStudent
{
    public static void RunOfflineRegressionTests()
    {
        using (var app = new HitStudent(new[] { "--demo" }))
        {
            string root = Path.Combine(AppDomain.CurrentDomain.BaseDirectory, "regression-" + Guid.NewGuid().ToString("N"));
            app.settings["studyRoot"] = root;
            Action<string, bool> check = (label, ok) => { if (!ok) throw new Exception(label); Console.WriteLine("PASS: " + label); };
            check("updates default to consent", !app.Option("autoUpdate"));
            check("study pages: a verbal course gets no formulas, one calm order, and the exam prep page has templates and one practice exam",
                StudySubjectPolicy.Contains("בקורס מילולי אין נוסחאות") && StudyLayoutPolicy.Contains("בלי סעיפים שחוזרים") && StudyLayoutPolicy.EndsWith(StudyCalmRules)
                && ExamPrepLayoutPolicy.Contains("id=\"tpl-1\"") && ExamPrepLayoutPolicy.Contains("מבחן אחד בלבד"));
            check("automatic downloads off", !app.Option("autoSync") && !app.Option("autoRecordings"));
            string course = "test-course";
            app.SaveLecture(course, new Dictionary<string, object> { { "num", 1 }, { "title", "Lecture 1" }, { "date", "2026-10-25" }, { "due", "" } });
            check("lecture persists", app.ManualLectures(course).Count == 1);
            string dir = app.LectureDir(course, 1);
            check("separate student lecture directory", dir.EndsWith(@"הרצאות\הרצאה 1"));
            check("homework directory", Directory.Exists(Path.Combine(dir, Exercises)));
            check("notebook directory", Directory.Exists(Path.Combine(dir, Notebook)));
            check("lecturer notes directory", Directory.Exists(Path.Combine(dir, LecturerNotes)));
            check("a lecture's files are routed to the right folder",
                HitStudent.LectureSubdir(dir, "", "slides.pdf") == Path.Combine(dir, LecturerNotes)
                && HitStudent.LectureSubdir(dir, "", "Sol_List_1.pdf") == Path.Combine(dir, Exercises)
                && HitStudent.LectureSubdir(dir, "notes", "my.pdf") == Path.Combine(dir, Notebook));
            check("summary lives in its own folder inside the lecture", app.StudyPagePath(course, 1) == Path.Combine(dir, SummaryName, SummaryHtmlName) && app.LecturePdfPath(course, 1) == Path.Combine(dir, SummaryName, SummaryPdfName));
            check("the interactive page and the PDF have different names", SummaryHtmlName != SummaryPdfName);
            check("a lecture's subfolders are valid save destinations", app.SafeDownloadFolder(@"הרצאות\הרצאה 1\תרגילים") == Path.Combine(LectureFolderName(1), Exercises)
                && app.SafeDownloadFolder(@"הרצאות\הרצאה 1\..") == SafeName(@"הרצאות\הרצאה 1\.."));
            check("default courses folder is HIT\\קורסים", HitStudent.DefaultStudyRootForTest().EndsWith(@"HIT\קורסים"));
            check("nested download destination", app.SafeDownloadFolder(@"הרצאות\הרצאה 1") == LectureFolderName(1));
            check("download traversal is flattened", !app.SafeDownloadFolder(@"..\..\outside").Contains("\\"));

            // Recordings: a short one is noticed (most likely one part of a lecture that was paused in Zoom), Zoom's answer is kept
            // without links, and a summary says whether the AI opened the transcript and how many points came only from the lecture.
            string vtt = "WEBVTT\n\n1\n00:00:03.000 --> 00:00:06.000\nד\"ר כהן: אוקיי, ממשיכים\n\n2\n00:52:10.000 --> 00:52:12.000\nד\"ר כהן: זה יהיה במבחן\n";
            check("the length of a transcript is its last stamp", TranscriptSeconds(VttToText(vtt, "T")) == 3130 && TranscriptSeconds("no stamps") == 0);
            check("a recording under 10 minutes is called short, a lecture is not",
                ShortRecordingNote(34).Contains("34 שניות") && ShortRecordingNote(3130) == "" && ShortRecordingNote(0) == "");
            var playInfo = app.json.Deserialize<Dictionary<string, object>>("{\"status\":true,\"result\":{\"viewMp4Url\":\"https://ssrweb.zoom.us/x.mp4?token=SECRET\",\"fileId\":\"abcdefghijklmnopqrstuvwxyz0123\",\"duration\":34,\"meet\":{\"topic\":\"C\"},"
                + "\"clips\":[{\"fileId\":\"f1\",\"startTime\":0},{\"fileId\":\"f2\",\"startTime\":34},{\"fileId\":\"f3\",\"startTime\":90}]}}");
            string shape = app.json.Serialize(PlayInfoShape(playInfo));
            check("Zoom's answer is kept without links or ids", !shape.Contains("https") && !shape.Contains("SECRET") && !shape.Contains("abcdefgh") && shape.Contains("\"duration\":34"));
            check("the parts Zoom lists for a recording are counted", PlayInfoParts(Dict(playInfo, "result")) == 3 && PlayInfoParts(Dict(playInfo, "result")["meet"]) == 1);
            check("a tool call gives the files and commands it names",
                string.Join("|", TouchedBy(new Dictionary<string, object> { { "file_path", "/a/b.pdf" }, { "command", "cat x" }, { "other", "y" } })) == "/a/b.pdf|cat x" && TouchedBy(null).Count == 0);
            var touchedFiles = new List<string> { @"C:\c\מחברת מרצה\slides.pdf", @"C:\c\הקלטה\הרצאה מספר 1 " + TranscriptSuffix + ".txt" };
            string marked = "<p><span class=\"from-lecture\">מהשיעור</span> דגש</p><li><span class='x from-lecture'>מהשיעור</span> עוד</li>";
            var sourcesSeen = SummarySources(touchedFiles, marked, 3130);
            check("the summary sources: the transcript was read, two points came from the lecture, the files by name",
                Bool(sourcesSeen, "known") && Bool(sourcesSeen, "transcriptRead") && Int(sourcesSeen, "fromLecture") == 2 && ((List<string>)sourcesSeen["files"]).Contains("slides.pdf"));
            check("the summary's line says the transcript was read and what it added", SourcesNote(sourcesSeen).Contains("התמלול נקרא (52 דקות)") && SourcesNote(sourcesSeen).Contains("2 נקודות מהשיעור"));
            check("a summary that never opened the transcript says so", SourcesNote(SummarySources(new List<string> { @"C:\c\slides.pdf" }, "", 3130)).Contains("לא פתח את התמלול"));
            check("without tool calls (ChatGPT) nothing is claimed", SourcesNote(SummarySources(new List<string>(), "", 3130)) == "" && SourcesNote(SummarySources(null, "", 3130)) == "");
            string recDir = Path.Combine(dir, RecordingFolder); Directory.CreateDirectory(recDir);
            File.WriteAllText(Path.Combine(recDir, "הרצאה מספר 1.mp4"), "x");
            File.WriteAllText(Path.Combine(recDir, "הרצאה מספר 1 " + TranscriptSuffix + ".txt"), VttToText("WEBVTT\n\n00:00:03.000 --> 00:00:05.000\nא: ממשיכים\n", "T"));
            check("a short recording is flagged in the lecture's info", app.json.Serialize(app.LocalInfo(course, 1)).Contains("3 שניות"));
            File.Delete(Path.Combine(recDir, "הרצאה מספר 1.mp4")); File.Delete(Path.Combine(recDir, "הרצאה מספר 1 " + TranscriptSuffix + ".txt"));
            app.SaveLecture(course, new Dictionary<string, object> { { "num", 2 }, { "date", "2026-02-31" } });
            check("invalid dates do not create lecture", app.ManualLectures(course).Count == 1);
            app.SaveLecture(course, new Dictionary<string, object> { { "num", 2 }, { "title", "Lecture 2" } });
            File.WriteAllText(Path.Combine(dir, "source.txt"), "version one");
            string original = app.LectureFingerprint(course, 2);
            check("fingerprint stable", original == app.LectureFingerprint(course, 2));
            File.WriteAllText(Path.Combine(dir, "source.txt"), "version two");
            check("prior lecture edit invalidates later summary", original != app.LectureFingerprint(course, 2));
            string current = app.LectureFingerprint(course, 1);
            File.WriteAllText(Path.Combine(app.LectureDir(course, 2), "later.txt"), "future");
            check("future lecture excluded", current == app.LectureFingerprint(course, 1));
            string examDir = Path.Combine(app.CourseDir(course), Exams); Directory.CreateDirectory(examDir);
            string exam = Path.Combine(examDir, "past-exam.pdf"); File.WriteAllText(exam, "new exam");
            check("new exam invalidates lecture summary", current != app.LectureFingerprint(course, 1));
            current = app.LectureFingerprint(course, 1);
            File.WriteAllText(exam, "corrected exam solution");
            check("changed exam invalidates lecture summary", current != app.LectureFingerprint(course, 1));
            current = app.LectureFingerprint(course, 1);

            Directory.CreateDirectory(Path.Combine(dir, SummaryName)); File.WriteAllText(Path.Combine(dir, SummaryName, SummaryPdfName), "generated"); File.WriteAllText(Path.Combine(dir, SummaryName, SummaryHtmlName), "generated");
            check("the summary files themselves do not change the fingerprint", current == app.LectureFingerprint(course, 1));
            File.WriteAllText(Path.Combine(dir, "unrelated.mp4"), "not a recording");
            var local = app.json.Deserialize<Dictionary<string,object>>(app.json.Serialize(app.LocalInfo(course, 1)));
            check("unrelated MP4 not listed as recording", Int(local, "videos") == 0);
            app.working = true; // Exercise queue construction without using Zoom or network.
            check("automatic recording refused", !app.QueueRecording(course, 1, "https://hit-ac-il.zoom.us/rec/play/test", false));
            check("manual recording accepted", app.QueueRecording(course, 1, "https://hit-ac-il.zoom.us/rec/play/test", true, "My lecture"));
            check("recording stored in current lecture", app.jobs.Last().Dir == Path.Combine(dir, RecordingFolder) && app.jobs.Last().Lecture == 1);
            check("custom file name retained", app.jobs.Last().Name == "My lecture");
            app.QueueRecording(course, 1, "https://hit-ac-il.zoom.us/rec/play/second", true, "My lecture");
            check("recording name collisions preserved", app.jobs.Last().Name == "My lecture (2)");
            // The course page of the lecturer: exams in an "exams" section (with solutions), formula sheets, a syllabus, a forum.
            var sections = app.json.Deserialize<List<Dictionary<string, object>>>("[{\"num\":0,\"title\":\"כללי\",\"items\":[{\"mod\":\"resource\",\"name\":\"סילבוס הקורס\",\"url\":\"u1\"},{\"mod\":\"forum\",\"name\":\"הודעות\",\"url\":\"u2\"}]},"
                + "{\"num\":3,\"title\":\"מבחנים לדוגמה\",\"items\":[{\"mod\":\"resource\",\"name\":\"מבחן 2023 מועד א\",\"url\":\"u3\"},{\"mod\":\"resource\",\"name\":\"פתרון\",\"url\":\"u4\"},{\"mod\":\"folder\",\"name\":\"עוד\",\"url\":\"u5\"}]},"
                + "{\"num\":4,\"title\":\"הרצאה 1\",\"items\":[{\"mod\":\"resource\",\"name\":\"שקפים\",\"url\":\"u6\"},{\"mod\":\"resource\",\"name\":\"מבחן אמצע 2022\",\"url\":\"u7\"}]}]");
            var exams = HitStudent.PickMoodleItems(sections, "exams");
            check("every item of the exams section is taken, with the solutions", exams.Select(i => Str(i, "url")).OrderBy(x => x).SequenceEqual(new[] { "u3", "u4", "u5", "u7" }));
            check("an exam named inside a lecture section is taken too, the slides are not", !exams.Any(i => Str(i, "url") == "u6"));
            var syllabus = HitStudent.PickMoodleItems(sections, "syllabus");
            check("only the syllabus is taken for the course information", syllabus.Count(x => !Bool(x, "discoveryOnly")) == 1 && syllabus.Any(x => Str(x, "url") == "u1"));
            var info = HitStudent.PickMoodleItems(app.json.Deserialize<List<Dictionary<string, object>>>("[{\"num\":0,\"title\":\"מידע על הקורס\",\"items\":[{\"mod\":\"resource\",\"name\":\"הודעה על שינוי חדר\",\"url\":\"i1\"}]}]"), "syllabus");
            check("an item in the course-info section is checked, not taken as the syllabus", info.Count == 1 && Bool(info[0], "discoveryOnly"));
            check("lectures, homework and exams are not syllabus candidates", HitStudent.NotSyllabusName("הרצאה 3.pdf") && HitStudent.NotSyllabusName("תרגיל 2.pdf") && HitStudent.NotSyllabusName("מבחן 2023.pdf") && !HitStudent.NotSyllabusName("סילבוס תרגילים.pdf"));
            check("a passing mention of the syllabus is not a syllabus", !HitStudent.LooksLikeSyllabus("=== hw2.pdf\nתרגיל 2\nכפי שמופיע בסילבוס, יש להגיש את התרגיל עד יום ראשון."));
            check("a syllabus is recognised by its title and parts", HitStudent.LooksLikeSyllabus("=== a.pdf\nסילבוס - מבני נתונים\nמטרות הקורס: ...\nהרכב הציון: מבחן 80%"));
            check("a syllabus without the word is recognised by three parts", HitStudent.LooksLikeSyllabus("מבני נתונים\nמטרות הקורס\nדרישות קדם: מבוא\nהרכב הציון: מבחן 80%"));
            // A zip of past exams inside the intro section ("מבחנים משנים קודמות") is found by its name and opened into the exams folder.
            var intro = app.json.Deserialize<List<Dictionary<string, object>>>("[{\"num\":0,\"title\":\"מבוא\",\"items\":[{\"mod\":\"resource\",\"name\":\"מבחנים משנים קודמות\",\"url\":\"z1\"},{\"mod\":\"resource\",\"name\":\"מצגת\",\"url\":\"z2\"}]}]");
            var introPicked = HitStudent.PickMoodleItems(intro, "exams");
            check("an item named like the plural 'past exams' is taken from any section", introPicked.Count == 1 && Str(introPicked[0], "url") == "z1");
            string zdir = Path.Combine(root, "zip-exams"); Directory.CreateDirectory(zdir);
            string zpath = Path.Combine(zdir, "exams.zip");
            using (var za = System.IO.Compression.ZipFile.Open(zpath, System.IO.Compression.ZipArchiveMode.Create))
            {
                foreach (string en in new[] { "2023/exam a.pdf", "2023/solution a.pdf", "../evil.exe", "run.bat" }) { var ze = za.CreateEntry(en); using (var w = new StreamWriter(ze.Open())) w.Write("x"); }
            }
            int unpacked = app.UnpackZip(zpath, zdir);
            check("zip opened safely and original archive is preserved", unpacked == 2 && File.Exists(Path.Combine(zdir, "2023_exam a.pdf")) && File.Exists(Path.Combine(zdir, "2023_solution a.pdf")) && File.Exists(zpath) && !File.Exists(Path.Combine(zdir, "evil.exe")) && !File.Exists(Path.Combine(zdir, "run.bat")));
            // What the host keeps of the student's study hours for "what to do today".
            var rawPlanner = app.json.Deserialize<Dictionary<string, object>>("{\"setup\":true,\"studyFrom\":\"9:30\",\"studyTo\":\"23:15\",\"energy\":{\"morning\":\"low\",\"noon\":\"huge\"},\"blocks\":[{\"day\":\"שלישי\",\"from\":\"13:00\",\"to\":\"17:00\",\"name\":\"עבודה\"},{\"day\":\"שלישי\",\"from\":\"17:00\",\"to\":\"13:00\"},{\"day\":\"x\",\"from\":\"01:00\",\"to\":\"02:00\"},{\"day\":\"שני\",\"from\":\"25:00\",\"to\":\"26:00\"}],\"extra\":\"drop-me\"}");
            var cleanPlanner = HitStudent.CleanPlanner(rawPlanner);
            var cleanEnergy = (Dictionary<string, object>)cleanPlanner["energy"];
            check("the host keeps valid hours and block, drops a reversed, unknown or broken block and extra fields", Bool(cleanPlanner, "setup") && Str(cleanPlanner, "studyFrom") == "09:30" && Str(cleanPlanner, "studyTo") == "23:15" && Str(cleanEnergy, "morning") == "low" && Str(cleanEnergy, "noon") == "medium" && ((System.Collections.ArrayList)cleanPlanner["blocks"]).Count == 1 && !cleanPlanner.ContainsKey("extra"));
            var reversed = HitStudent.CleanPlanner(app.json.Deserialize<Dictionary<string, object>>("{\"studyFrom\":\"20:00\",\"studyTo\":\"08:00\"}"));
            check("a reversed study window goes back to the defaults, and nothing at all is valid too", Str(reversed, "studyFrom") == "08:00" && Str(HitStudent.CleanPlanner(null), "studyTo") == "22:00");
            string sdir = Path.Combine(root, "zip-syllabus"); Directory.CreateDirectory(sdir);
            string spath = Path.Combine(sdir, "syllabus.zip");
            using (var za = System.IO.Compression.ZipFile.Open(spath, System.IO.Compression.ZipArchiveMode.Create))
            {
                foreach (string en in new[] { "סילבוס/סילבוס.pdf", "סילבוס/הרצאה 1.pdf" }) { var ze = za.CreateEntry(en); using (var w = new StreamWriter(ze.Open())) w.Write("x"); }
            }
            string sOut = Path.Combine(sdir, "out");
            check("a syllabus zip gives only the syllabus, not the lectures in it", app.UnpackZip(spath, sOut, "syllabus", 0, "סילבוס syllabus.zip") == 1 && Directory.GetFiles(sOut).Length == 1);
            RunHelperTests(app, root, check);
            RunBrainTests(app, root, check);
            RunLifecycleTests(app, root, check);
            Console.WriteLine("Offline regression checks complete. Fixtures: " + root);
        }
    }


    static void RunLifecycleTests(HitStudent app, string root, Action<string, bool> check)
    {
        var gate = new System.Threading.Tasks.TaskCompletionSource<bool>(); int operations = 0;
        Run(async () => {
            var a = app.RunCourseOperation("A", "info", async () => {operations++;await gate.Task;});
            var duplicate = app.RunCourseOperation("A", "info", () => {operations++;return gate.Task;});
            var b = app.RunCourseOperation("B", "info", async () => {operations++;await gate.Task;});
            check("course operations are independent and duplicate clicks do not restart work", operations == 2 && app.courseOperations.Count == 2);
            gate.SetResult(true);await System.Threading.Tasks.Task.WhenAll(a,b,duplicate);
            await app.RunCourseOperation("A", "info", () => {throw new Exception("expected failure");});
            check("completed and failed course operations release their busy state", app.courseOperations.Count == 0);
            return true;
        });
        int active = 0, peak = 0, calls = 0;
        app.summaryWorkOverride = async (course, num) => {
            active++; peak = Math.Max(peak, active); calls++;
            await System.Threading.Tasks.Task.Delay(40);
            string page = app.StudyPagePath(course, num); Directory.CreateDirectory(Path.GetDirectoryName(page));
            File.WriteAllText(page, "<html><body>complete</body></html>"); active--;
            return new AiResult { Provider = "claude" };
        };
        Run(async () => { var a = app.LecturePdfAsync("queue-a", 1, "one"); var b = app.LecturePdfAsync("queue-b", 1, "two"); var dup = app.LecturePdfAsync("queue-a", 1, "one"); await System.Threading.Tasks.Task.WhenAll(a,b,dup); return true; });
        check("multiple courses serialize and duplicate clicks do not spend tokens", calls == 2 && peak == 1 && app.summaryQueued.Count == 0);
        string previous = app.StudyPagePath("queue-a", 1);
        app.summaryWorkOverride = (course, num) => { File.WriteAllText(previous, "broken partial output"); return System.Threading.Tasks.Task.FromResult(new AiResult { Error = true }); };
        Run(() => app.LecturePdfAsync("queue-a", 1, "one", false, true));
        check("failed regeneration restores the last complete summary", File.ReadAllText(previous).Contains("complete") && File.ReadAllText(previous + ".interrupted").Contains("broken"));
        app.summaryWorkOverride = (course, num) => { app.shuttingDown = true; File.WriteAllText(previous, "interrupted on close"); return System.Threading.Tasks.Task.FromResult(new AiResult { Error = true }); };
        Run(() => app.LecturePdfAsync("queue-a", 1, "one", false, true)); app.shuttingDown = false;
        check("closing retains a durable pending job and the previous page", File.Exists(app.PendingSummary("queue-a",1)) && File.ReadAllText(previous).Contains("complete"));
        app.summaryWorkOverride = (course, num) => System.Threading.Tasks.Task.FromResult(new AiResult { Error = true, Text = "test only" });
        var notesMessage = new Dictionary<string, object> { { "course", "queue-a" }, { "num", 1 }, { "title", "one" }, { "notes", "רק שאלות 1–2; לפרט את השיטה" } };
        app.StartLectureSummary(notesMessage);
        check("summary notes saved per lecture without leaking to other courses", app.SummaryNotes("queue-a",1).Contains("1–2") && app.SummaryNotes("queue-b",1) == "");
        notesMessage["notes"] = ""; app.StartLectureSummary(notesMessage);
        check("summary notes can be cleared", app.SummaryNotes("queue-a",1) == "");
        app.summaryWorkOverride = null;
        // An extra summary: its own name and notes in its own folder; the main summary's notes stay as they were.
        app.StartLectureSummary(new Dictionary<string, object> { { "course", "queue-a" }, { "num", 1 }, { "title", "one" }, { "notes", "הערה של הסיכום הראשי" } });
        ExtraSummary ran = null;
        app.extraWorkOverride = (course, num, extra) => { ran = extra; return System.Threading.Tasks.Task.FromResult(new AiResult { Provider = "claude" }); };
        app.StartLectureSummary(new Dictionary<string, object> { { "course", "queue-a" }, { "num", 1 }, { "title", "one" }, { "extra", "תמציתי/למבחן. " }, { "notes", "לכתוב סיכום תמציתי" } });
        for (int i = 0; i < 50 && ran == null; i++) { Application.DoEvents(); System.Threading.Thread.Sleep(10); }
        check("an extra summary runs with its own name and notes and leaves the main notes", ran != null && ran.Name == "תמציתי_למבחן" && ran.Notes == "לכתוב סיכום תמציתי" && app.SummaryNotes("queue-a",1) == "הערה של הסיכום הראשי");
        ran = null;
        app.StartLectureSummary(new Dictionary<string, object> { { "course", "queue-a" }, { "num", 1 }, { "title", "one" }, { "extra", "ריק" }, { "notes", "  " } });
        app.StartLectureSummary(new Dictionary<string, object> { { "course", "queue-a" }, { "num", 1 }, { "title", "one" }, { "extra", "  " }, { "notes", "משהו" } });
        check("an extra summary needs a name and notes", ran == null);
        check("an extra summary's name is a safe folder name of up to 40 letters", ExtraSummaryName(string.Concat(Enumerable.Repeat("a/b\\c:", 10))).Length <= 40 && !System.Text.RegularExpressions.Regex.IsMatch(ExtraSummaryName("../x.y/z"), "[/\\\\:.]"));
        app.extraWorkOverride = null;
        string xdir = app.ExtraSummaryDir("queue-a", 1, "למבחן"); Directory.CreateDirectory(xdir);
        File.WriteAllText(Path.Combine(xdir, SummaryHtmlName), "<html>ממוקד</html>"); File.WriteAllText(Path.Combine(xdir, ExtraFocusName), "רק מה שיהיה במבחן");
        var xs = app.ExtraSummaryList("queue-a", 1);
        check("the lecture lists its extra summaries with the notes they were made with", xs.Count == 1 && (string)xs[0]["name"] == "למבחן" && (string)xs[0]["notes"] == "רק מה שיהיה במבחן");
        check("deleting an extra summary removes only its folder", app.DeleteExtraSummary("queue-a", 1, "למבחן") && app.ExtraSummaryList("queue-a", 1).Count == 0 && !app.DeleteExtraSummary("queue-a", 1, "אין כזה"));
        string fixture = Path.Combine(root, "math", "lesson.html"); Directory.CreateDirectory(Path.GetDirectoryName(fixture));
        File.WriteAllText(fixture, "<html><head><script src='https://cdn.example/katex.min.js'></script></head><body dir='rtl'>מהירות $v^2-v_0^2=2a\\Delta x$ וגם \\(x+1\\) <details><summary>פתרון</summary>עברית ואנגלית</details></body></html>");
        app.PrepareStudyPage(fixture); app.PrepareStudyPage(fixture);
        string repaired = File.ReadAllText(fixture);
        check("study page repair is offline, idempotent and preserves interaction", repaired.Contains(".sumit-math/katex.min.js") && !repaired.Contains("cdn.example") && System.Text.RegularExpressions.Regex.Matches(repaired,"sumit-render-start").Count == 1 && repaired.Contains("<details>"));
        string bookPage = Path.Combine(root, "math", "book.html");
        File.WriteAllText(bookPage, "<!doctype html><html dir=\"rtl\"><head><meta charset=\"utf-8\"></head><body><div class=\"wrap\"><header class=\"top\"><h1>נושא</h1></header><nav class=\"toc\"><a href=\"#must\">חובה</a><a href=\"#core\">ליבה</a><a href=\"#use\">תרגילים</a></nav><h2 id=\"must\">🎯 מה חובה</h2><p>מהירות $v=x/t$</p><h2 id=\"core\">הסבר</h2><p>$$a=\\frac{\\Delta v}{\\Delta t}$$</p><h2 id=\"use\">🎯 שימוש בתרגילים</h2><p>שאלה 1</p><footer>f</footer></div></body></html>", new System.Text.UTF8Encoding(false));
        app.PrepareStudyPage(bookPage); app.PrepareStudyPage(bookPage);
        string bookHtml = File.ReadAllText(bookPage);
        check("diagram support is offline and added once", System.Text.RegularExpressions.Regex.Matches(bookHtml, "data-sumit-diagrams").Count == 1 && File.Exists(Path.Combine(Path.GetDirectoryName(bookPage), ".sumit-math", "study-diagrams.js")));
        string mathDir = Path.Combine(Path.GetDirectoryName(bookPage), ".sumit-math");
        var fontUrls = System.Text.RegularExpressions.Regex.Matches(File.ReadAllText(Path.Combine(mathDir, "study-book.css")), "url\\(\"(fonts/[^\"]+)\"\\)").Cast<System.Text.RegularExpressions.Match>().Select(m => m.Groups[1].Value).ToList();
        check("the summary fonts (Assistant and Rubik) are next to the page, every file the style names, with their license", fontUrls.Count >= 4 && fontUrls.All(u => File.Exists(Path.Combine(mathDir, u.Replace('/', Path.DirectorySeparatorChar)))) && fontUrls.Any(u => u.Contains("assistant")) && fontUrls.Any(u => u.Contains("rubik")) && File.Exists(Path.Combine(mathDir, "fonts", "assistant", "OFL.txt")) && File.Exists(Path.Combine(mathDir, "fonts", "rubik", "OFL.txt")));
        var emojiUrls = System.Text.RegularExpressions.Regex.Matches(File.ReadAllText(Path.Combine(mathDir, "study-book.css")), "url\\(\"(emoji/[^\"]+)\"\\)").Cast<System.Text.RegularExpressions.Match>().Select(m => m.Groups[1].Value).ToList();
        check("the Fluent emojis of the summary are next to the page, every one the style names, with their license", emojiUrls.Count >= 10 && emojiUrls.All(u => File.Exists(Path.Combine(mathDir, u.Replace('/', Path.DirectorySeparatorChar)))) && File.Exists(Path.Combine(mathDir, "emoji", "LICENSE.txt")));
        check("the study page becomes a book, added once", System.Text.RegularExpressions.Regex.Matches(bookHtml, "data-sumit-book").Count == 2 && File.Exists(Path.Combine(Path.GetDirectoryName(bookPage), ".sumit-math", "study-book.js")) && bookHtml.Contains("sumit-render-start"));        string sample = Environment.GetEnvironmentVariable("SUMIT_STUDY_SAMPLE");
        if (!string.IsNullOrEmpty(sample) && File.Exists(sample)) {
            string actual = Path.Combine(root, "actual-study", "lesson.html"); Directory.CreateDirectory(Path.GetDirectoryName(actual));
            File.Copy(sample, actual, true); app.PrepareStudyPage(actual);
            check("existing student page repaired on a copy", File.ReadAllText(actual).Contains("sumit-render-start"));
        }
        string archive = Path.Combine(root,"nested.zip"), target = Path.Combine(root,"nested-out"); Directory.CreateDirectory(target);
        using(var zip = System.IO.Compression.ZipFile.Open(archive,System.IO.Compression.ZipArchiveMode.Create)) {
            using(var inner = new System.IO.Compression.ZipArchive(zip.CreateEntry("bundle.zip").Open(), System.IO.Compression.ZipArchiveMode.Create)) {
                using(var w=new StreamWriter(inner.CreateEntry("מבחנים/2024/פתרונות.pdf").Open())) w.Write("solution");
                using(var w=new StreamWriter(inner.CreateEntry("../unrelated.txt").Open())) w.Write("irrelevant");
            }
        }
        check("generic nested zip discovers solutions by parent folder", app.UnpackZip(archive,target,"exams") == 1 && Directory.GetFiles(target).Length == 1);
        check("archive rescanning is idempotent", app.UnpackZip(archive,target,"exams") == 1 && Directory.GetFiles(target).Length == 1);
    }
    // The form installs a WinForms synchronization context, so awaits would wait for a message loop that is not running here.
    static T Run<T>(Func<System.Threading.Tasks.Task<T>> work) { return System.Threading.Tasks.Task.Run(work).GetAwaiter().GetResult(); }

    // Gemini / ChatGPT helpers against a fake local server: nothing here touches the internet or a real key.
    static void RunHelperTests(HitStudent app, string root, Action<string, bool> check)
    {
        var requests = new List<string>();
        var heads = new List<string>();
        int geminiStatus = 200;
        var listener = new System.Net.HttpListener();
        string baseUrl = "http://127.0.0.1:" + new Random().Next(20000, 40000) + "/";
        listener.Prefixes.Add(baseUrl);
        listener.Start();
        var serve = System.Threading.Tasks.Task.Run(() =>
        {
            while (listener.IsListening)
            {
                System.Net.HttpListenerContext c;
                try { c = listener.GetContext(); } catch { return; }
                string body = new StreamReader(c.Request.InputStream, System.Text.Encoding.UTF8).ReadToEnd();
                lock (requests) { requests.Add(c.Request.Url.AbsolutePath + " " + body); heads.Add((c.Request.Headers["x-goog-api-key"] ?? "") + "|" + (c.Request.Headers["Authorization"] ?? "")); }
                bool gem = c.Request.Url.AbsolutePath.Contains("generateContent");
                int status = gem ? (c.Request.Url.AbsolutePath.Contains("missing-model") ? 404 : geminiStatus) : 200;
                string reply = status != 200 ? "{\"error\":{\"message\":\"quota\"}}"
                    : gem ? "{\"candidates\":[{\"content\":{\"parts\":[{\"text\":\"תשובה מ-Gemini $x^2$\"}]}}]}"
                    : "{\"choices\":[{\"message\":{\"content\":\"תשובה מ-ChatGPT\"}}]}";
                byte[] bytes = System.Text.Encoding.UTF8.GetBytes(reply);
                c.Response.StatusCode = status; c.Response.ContentType = "application/json";
                c.Response.OutputStream.Write(bytes, 0, bytes.Length); c.Response.Close();
            }
        });
        Environment.SetEnvironmentVariable("SUMIT_GEMINI_URL", baseUrl.TrimEnd('/'));
        Environment.SetEnvironmentVariable("SUMIT_OPENAI_URL", baseUrl.TrimEnd('/'));
        try
        {
            app.geminiSignedOverride = false; app.codexSignedIn = false;   // whatever this PC is signed in to, the key tests start from nothing
            check("no helper without a key", app.HelperOrder().Count == 0);
            app.settings["geminiKey"] = Protect(new string('g', 30)); app.settings["openaiKey"] = Protect(new string('o', 30));
            check("auto: Gemini first, then ChatGPT", string.Join(",", app.HelperOrder()) == "gemini,openai");
            app.settings["helperPref"] = "openai";
            check("the student can prefer ChatGPT", string.Join(",", app.HelperOrder()) == "openai,gemini");
            app.settings["helperPref"] = "claude";
            check("Claude only means no helpers", app.HelperOrder().Count == 0);
            app.settings["helperPref"] = "auto";

            var msgs = new List<Tuple<string, string>> { Tuple.Create("user", "מה זה אינטגרל?") };
            var r = Run(() => app.HelperAsk("system text", msgs));
            check("Gemini answers", !r.Error && r.Provider == "gemini" && r.Text.Contains("Gemini"));
            check("the key travels in a header and the system text and question in the body", heads[0].StartsWith(new string('g', 30)) && requests[0].Contains("system text") && requests[0].Contains("systemInstruction") && !requests[0].Contains(new string('g', 30)));
            geminiStatus = 429;
            r = Run(() => app.HelperAsk("system text", msgs));
            check("a limit on Gemini passes the question to ChatGPT", !r.Error && r.Provider == "openai" && r.Text.Contains("ChatGPT") && heads.Last().Contains("Bearer " + new string('o', 30)));
            geminiStatus = 200;

            // Summary chat starts with Gemini even when general chat prefers another provider, and falls back to ChatGPT.
            app.settings["helperPref"] = "claude";
            string fullSummary = FullSummaryContext("<script>DROP-ME</script><p>BEGIN</p>" + new string('x', 70000) + "<details><p>HIDDEN-END $x^2$</p></details><svg><text>DIAGRAM</text></svg>");
            int before = requests.Count;
            r = Run(() => app.SummaryGemini(fullSummary, msgs, new byte[] { 1, 2, 3 }));
            check("summary Gemini ignores general provider order and receives complete context plus selected image", !r.Error && requests.Count == before + 1 && requests.Last().Contains("HIDDEN-END") && requests.Last().Contains("DIAGRAM") && requests.Last().Contains("inline_data") && !requests.Last().Contains("DROP-ME"));
            geminiStatus = 429; before = requests.Count;
            r = Run(() => app.SummaryGemini(fullSummary, msgs, null));
            check("a Gemini limit in the summary chat passes the conversation to ChatGPT", !r.Error && r.Provider == "openai" && requests.Last().Contains("/v1/chat/completions") && requests.Last().Contains("HIDDEN-END"));
            geminiStatus = 200; before = requests.Count;
            r = Run(() => app.SummaryGemini(fullSummary, msgs, null, 350));
            check("the summary chat caps the answer at 350 tokens", !r.Error && requests.Count == before + 1 && requests.Last().Contains("\"maxOutputTokens\":350"));
            app.settings["helperPref"] = "auto"; app.settings["geminiModel"] = "missing-model"; before = requests.Count;
            r = Run(() => app.HelperAsk("system text", msgs));
            check("a Gemini model that no longer exists moves to gemini-flash-latest", !r.Error && requests.Count == before + 2 && requests.Last().Contains("/models/gemini-flash-latest:"));
            app.settings.Remove("geminiModel");
            var savedGeminiKey = app.settings["geminiKey"]; var savedOpenAiKey = app.settings["openaiKey"];
            app.settings.Remove("geminiKey"); app.settings.Remove("openaiKey"); before = requests.Count;
            r = Run(() => app.SummaryGemini(fullSummary, msgs, null));
            check("nothing connected sends no requests to any provider", r.Error && requests.Count == before);
            app.settings["geminiKey"] = savedGeminiKey; app.settings["openaiKey"] = savedOpenAiKey; app.settings["helperPref"] = "auto";
            check("a pasted question loses its markup and extra spaces, not its math", CleanChatText("  מה  זה <span style=\"x\">אינטגרל</span>?\n\n\n\nאם a<b and c>d  ") == "מה זה אינטגרל?\n\nאם a<b and c>d");

            // A lecture question is answered from the digests and the summary the app already has.
            string course = "helper-course";
            Directory.CreateDirectory(Path.Combine(app.CourseDir(course), SumitDir, "digests"));
            File.WriteAllText(Path.Combine(app.CourseDir(course), SumitDir, "digests", "הרצאה 1.md"), "DIGEST-ONE נוסחת רימן");
            check("nothing to read yet: the question goes to Claude", app.HelperContext("empty-course", "lesson:1") == null && app.HelperContext(course, "course") == null);
            check("a later lecture is built on the earlier digests", app.HelperContext(course, "lesson:3").Contains("DIGEST-ONE"));
            app.SaveLecture(course, new Dictionary<string, object> { { "num", 2 }, { "title", "L2" } });
            Directory.CreateDirectory(Path.GetDirectoryName(app.StudyPagePath(course, 2)));
            File.WriteAllText(app.StudyPagePath(course, 2), "<html><style>.x{}</style><body><h2>SECTION-TWO</h2><script>alert(1)</script><p>טקסט <b>חשוב</b> &amp; נוסחה $a+b$</p></body></html>");
            string ctx = app.HelperContext(course, "lesson:2");
            check("the context holds the earlier digest and the summary text, without markup", ctx != null && ctx.Contains("DIGEST-ONE") && ctx.Contains("SECTION-TWO") && ctx.Contains("חשוב") && ctx.Contains("$a+b$") && !ctx.Contains("<b>") && !ctx.Contains("alert(1)"));
            check("a later lecture is not mixed in", !app.HelperContext(course, "lesson:1").Contains("SECTION-TWO"));
            check("the lecture's own summary comes before the digests", ctx.IndexOf("SECTION-TWO") < ctx.IndexOf("DIGEST-ONE"));
            // Token budget: a long course sends its nearest material and stays under the cap.
            for (int k = 3; k <= 12; k++) File.WriteAllText(Path.Combine(app.CourseDir(course), SumitDir, "digests", "הרצאה " + k + ".md"), "DIGEST-" + k + " " + new string('ד', 9000));
            app.SaveLecture(course, new Dictionary<string, object> { { "num", 12 }, { "title", "L12" } });
            Directory.CreateDirectory(Path.GetDirectoryName(app.StudyPagePath(course, 12)));
            File.WriteAllText(app.StudyPagePath(course, 12), "<html><body><h2>PAGE-TWELVE</h2><p>" + new string('ס', 80000) + "</p></body></html>");
            string big = app.HelperContext(course, "lesson:12");
            check("a long course stays within the context budget", big.Length <= 60000);
            check("the budget keeps the lecture's summary and its own digest", big.Contains("PAGE-TWELVE") && big.Contains("DIGEST-12") && big.Contains("DIGEST-11"));
            check("the budget drops the oldest digests first", !big.Contains("DIGEST-ONE") && !big.Contains("DIGEST-3 "));
            var said = new List<string>();
            bool answered = Run(() => app.HelperChat(course, "lesson:2", "תסביר לי", (role, t) => said.Add(role + ":" + t)));
            check("the chat is answered by a helper and remembered", answered && said.Count == 1 && said[0].StartsWith("assistant:") && app.LoadMeta(course).ContainsKey("lectureChatHistories"));
            check("the question reached the helper with the lecture's text", requests.Last().Contains("SECTION-TWO") && requests.Last().Contains("תסביר לי"));

            // A page read by a helper updates the timetable, the exams and the holidays.
            app.settings["studyRoot"] = Path.Combine(root, "courses");
            var data = app.json.Deserialize<Dictionary<string, object>>("{\"classes\":[{\"day\":\"ראשון\",\"start\":\"08:30\",\"end\":\"11:00\",\"course\":\"אינפי\"}],\"exams\":[{\"course\":\"אינפי\",\"moed\":\"א\",\"date\":\"2027-02-03\"}],\"semesterStart\":\"2026-10-18\",\"holidays\":[{\"name\":\"חנוכה\",\"from\":\"2026-12-06\",\"to\":\"2026-12-07\"}]}");
            app.ApplySchedule(data);
            var data2 = app.json.Deserialize<Dictionary<string, object>>("{\"classes\":[],\"exams\":[{\"course\":\"פיזיקה\",\"moed\":\"א\",\"date\":\"2027-02-10\"}],\"holidays\":[]}");
            app.ApplySchedule(data2);
            var tt = app.json.Deserialize<Dictionary<string, object>>(File.ReadAllText(app.TimetableJson));
            var ac = app.json.Deserialize<Dictionary<string, object>>(File.ReadAllText(app.AcademicJson));
            check("a second page keeps the classes and adds the exam", ((System.Collections.ArrayList)tt["classes"]).Count == 1 && ((System.Collections.ArrayList)tt["exams"]).Count == 2);
            check("the semester start and holidays are kept", Str(ac, "semesterStart") == "2026-10-18" && ((System.Collections.ArrayList)ac["holidays"]).Count == 1);
            check("JSON is found inside a code fence", JsonFromAnswer("```json\n{\"a\":1}\n```", app.json) != null && JsonFromAnswer("no json here", app.json) == null);
        }
        finally { listener.Stop(); Environment.SetEnvironmentVariable("SUMIT_GEMINI_URL", null); Environment.SetEnvironmentVariable("SUMIT_OPENAI_URL", null); }
    }

    // ChatGPT and Gemini on the student's subscription, with fake command-line tools that behave like the real ones.
    static void RunBrainTests(HitStudent app, string root, Action<string, bool> check)
    {
        string fakes = Path.Combine(root, "fakes");
        Directory.CreateDirectory(fakes);
        File.WriteAllText(Path.Combine(fakes, "fake.ps1"), @"[Console]::OutputEncoding = New-Object System.Text.UTF8Encoding($false)
$argline = $env:FAKE_ARGS
if ($argline -match 'login' -and $argline -match 'status') { 'Logged in using ChatGPT'; exit 0 }
if ($env:FAKE_AGY_LOGIN -eq '1') {
  if ($argline -match 'READY') { if ($env:FAKE_VERIFY_WAIT -eq '1') { Start-Sleep 60 }; Write-Host 'READY'; exit 0 }
  if ($env:FAKE_AGY_WAIT -eq '1') { Start-Sleep 60; exit 0 }
  Start-Sleep 2; Set-Content -Path $env:FAKE_AGY_CRED -Value 'saved'; Start-Sleep 60; exit 0   # the sign-in screen: the account gets saved a moment later
}
if ($env:FAKE_LOGIN -eq '1') {
  if ($env:CI) { [Console]::Error.WriteLine('non-interactive session'); exit 41 }   # like the real Gemini CLI: with CI set it never opens a browser
  Write-Host -NoNewline 'Opening authentication page in your browser. Do you want to continue? [Y/n]: '   # no line break, like the real one
  [Console]::InputEncoding = New-Object System.Text.UTF8Encoding($false)   # like node: the input is UTF-8 (the app may put a byte-order mark in front)
  $line = [Console]::In.ReadLine()
  if ($line -and $line.Trim().TrimStart([char]0xFEFF) -eq 'Y') { Set-Content -Path $env:FAKE_LOGIN_FLAG -Value 'signed-in'; Write-Host 'https://accounts.example/login?x=1'; Start-Sleep 1 }
  exit 0
}
if ($env:FAKE_NAME -eq 'gemini') { $text = Get-Content -Raw -Encoding UTF8 -Path (Join-Path (Get-Location) 'material.txt') } else { $text = [Console]::In.ReadToEnd() }
if ($env:FAKE_IMAGE -eq '1') { Write-Output ('image=' + (Test-Path -LiteralPath 'selection.png') + '; instructed=' + ($text -match 'selection.png')); exit 0 }
if ($env:FAKE_FAIL -eq '1') { [Console]::Error.WriteLine('usage limit reached'); exit 1 }
if ($env:FAKE_REPLY) { $ans = $env:FAKE_REPLY } else { $ans = $env:FAKE_NAME + ' saw ' + $text.Length + ' chars; marker=' + ($text -match 'MARKER-Q') }
$m = [regex]::Match($argline, '\s-o\s+(\S+)')
if ($env:FAKE_NAME -eq 'codex' -and $m.Success) {
  $outFile = $m.Groups[1].Value.Trim('""')
  [System.IO.File]::WriteAllText($outFile, [string]$ans, (New-Object System.Text.UTF8Encoding($false)))
} else { $ans }
");
        foreach (string name in new[] { "codex", "gemini" })
            File.WriteAllText(Path.Combine(fakes, "fake-" + name + ".cmd"), "@echo off\r\nset FAKE_NAME=" + name + "\r\nset FAKE_ARGS=%*\r\npowershell -NoProfile -ExecutionPolicy Bypass -File \"%~dp0fake.ps1\"\r\n");
        Environment.SetEnvironmentVariable("SUMIT_CODEX", Path.Combine(fakes, "fake-codex.cmd"));
        Environment.SetEnvironmentVariable("SUMIT_AGY", Path.Combine(fakes, "fake-gemini.cmd"));
        try
        {
            // Nothing connected by key; both signed in by account.
            app.settings.Remove("geminiKey"); app.settings.Remove("openaiKey"); app.settings["helperPref"] = "auto";
            app.codexSignedIn = false; app.geminiSignedOverride = false;
            check("not signed in: no helper", app.HelperOrder().Count == 0);
            app.codexSignedIn = true; app.geminiSignedOverride = true;
            check("signed in with the accounts: both helpers, Gemini first", string.Join(",", app.HelperOrder()) == "gemini,openai" && app.HelperMode("gemini") == "account" && app.HelperMode("openai") == "account");

            var msgs = new List<Tuple<string, string>> { Tuple.Create("user", "MARKER-Q " + new string('x', 120000)) };
            var r = Run(() => app.HelperAsk("system", msgs));
            check("Gemini answers through the account, a long text goes in on stdin", !r.Error && r.Provider == "gemini" && r.Text.Contains("gemini saw") && r.Text.Contains("marker=True") && !r.Text.Contains("saw 0 "));
            Environment.SetEnvironmentVariable("FAKE_IMAGE", "1");
            r = Run(() => app.SummaryGemini("system", msgs, new byte[] { 1, 2, 3 }));
            check("Gemini account gets selected image file and reading instructions", !r.Error && r.Provider == "gemini" && r.Text.Contains("image=True") && r.Text.Contains("instructed=True"));
            Environment.SetEnvironmentVariable("FAKE_IMAGE", null);
            r = Run(() => app.HelperAsk("system", msgs, "openai"));
            check("ChatGPT answers through the account", !r.Error && r.Provider == "openai" && r.Text.Contains("codex saw") && r.Text.Contains("marker=True"));

            Environment.SetEnvironmentVariable("FAKE_FAIL", "1");
            r = Run(() => app.HelperAsk("system", msgs));
            check("a limit on the subscription is reported as a limit", r.Error && r.Limit);
            Environment.SetEnvironmentVariable("FAKE_FAIL", null);

            // The sign-in: the tool asks "[Y/n]", the app answers, the browser would open, the account is signed in.
            string flag = Path.Combine(fakes, "signed.txt");
            Environment.SetEnvironmentVariable("FAKE_LOGIN", "1"); Environment.SetEnvironmentVariable("FAKE_LOGIN_FLAG", flag);
            Run(async () => { await app.RunLogin(Path.Combine(fakes, "fake-gemini.cmd"), "-p hello", "gemini", () => File.Exists(flag), true); return 0; });
            check("the sign-in is answered by the app", File.Exists(flag));
            Environment.SetEnvironmentVariable("FAKE_LOGIN", null);

            // Gemini's sign-in (Antigravity): its sign-in screen runs, the account gets saved, and a tiny question proves it works.
            string credFlag = Path.Combine(fakes, "agy-credential.txt");
            Environment.SetEnvironmentVariable("FAKE_AGY_LOGIN", "1"); Environment.SetEnvironmentVariable("FAKE_AGY_CRED", credFlag); Environment.SetEnvironmentVariable("SUMIT_AGY_CRED", credFlag);
            app.settings["agyOk"] = false; app.geminiSignedOverride = null;
            bool signedIn = Run(() => app.LoginAgy());
            check("Gemini sign-in: once the account is saved the app is connected", signedIn && Bool(app.settings, "agyOk") && app.HelperMode("gemini") == "account");
            File.Delete(credFlag);
            Environment.SetEnvironmentVariable("FAKE_AGY_WAIT", "1");
            app.AgyLoginTimeoutSeconds = 1;
            var loginWatch = System.Diagnostics.Stopwatch.StartNew();
            signedIn = Run(() => app.LoginAgy());
            check("Gemini sign-in times out without claiming connected", !signedIn && !Bool(app.settings, "agyOk") && loginWatch.Elapsed.TotalSeconds < 10);
            app.AgyLoginTimeoutSeconds = 300;
            loginWatch.Restart();
            signedIn = Run(async () => { var pending = app.LoginAgy(); await System.Threading.Tasks.Task.Delay(200); app.CancelAgyLogin(); return await pending; });
            check("Gemini sign-in can be cancelled promptly", !signedIn && app.agyLoginProcess == null && loginWatch.Elapsed.TotalSeconds < 10);
            Environment.SetEnvironmentVariable("FAKE_AGY_WAIT", null);
            Environment.SetEnvironmentVariable("FAKE_VERIFY_WAIT", "1");
            signedIn = Run(async () => {
                var pending = app.LoginAgy();
                for (int attempt = 0; attempt < 100; attempt++) {
                    if (app.agyLoginProcess != null && app.agyLoginProcess.StartInfo.Arguments.Contains("READY")) break;
                    await System.Threading.Tasks.Task.Delay(100);
                }
                app.CancelAgyLogin(); return await pending;
            });
            check("Gemini verification is cancellable too", !signedIn && app.agyLoginProcess == null);
            Environment.SetEnvironmentVariable("FAKE_VERIFY_WAIT", null);
            File.Delete(credFlag);
            Environment.SetEnvironmentVariable("FAKE_AGY_LOGIN", null);
            app.codexSignedIn = true; app.geminiSignedOverride = true;

            bool wasLogged = app.claudeLoggedIn; app.claudeLoggedIn = true;
            var routed = new List<string>();
            app.aiWorkOverride = provider => { routed.Add(provider); return System.Threading.Tasks.Task.FromResult(new AiResult { Error = provider != "gemini", Text = provider != "gemini" ? "usage limit reached" : "ready" }); };
            var routedResult = Run(() => app.RunAi("routing", root, "test", null, null, null));
            check("generation falls back Claude then ChatGPT then Gemini", string.Join(",", routed) == "claude,openai,gemini" && routedResult.Provider == "gemini" && !routedResult.Error);
            routed.Clear(); app.aiWorkOverride = provider => { routed.Add(provider); return System.Threading.Tasks.Task.FromResult(new AiResult { Error = true, Text = "invalid input" }); };
            Run(() => app.RunAi("routing", root, "test", null, null, null));
            check("non-quota errors do not spend another provider", routed.Count == 1);
            app.aiWorkOverride = null; app.claudeLoggedIn = wasLogged;
            // Claude CLI: none of the student's own MCP servers, and a lighter model for chats and short reading jobs.
            app.settings.Remove("claudeCliModel");
            string sumArgs = app.ClaudeArgs("sum|c|1", null, null), chatArgs = app.ClaudeArgs("chat|c|lesson:1", "S1", "SYS");
            check("Claude runs without the student's MCP servers", sumArgs.Contains(" --strict-mcp-config") && chatArgs.Contains(" --strict-mcp-config"));
            check("a study page keeps the account's own model", !sumArgs.Contains("--model") && ClaudeModelFor("exam|c", new Dictionary<string, object>()) == null && ClaudeModelFor("hw|c", new Dictionary<string, object>()) == null);
            check("a chat, the timetable and the syllabus run on Sonnet", chatArgs.Contains(" --model " + Q("sonnet")) && ClaudeModelFor("timetable", new Dictionary<string, object>()) == "sonnet" && ClaudeModelFor("info|c", new Dictionary<string, object>()) == "sonnet");
            check("a chat resumes its session with its system text", chatArgs.Contains(" --resume " + Q("S1")) && chatArgs.Contains(" --append-system-prompt " + Q("SYS")));
            check("the model setting overrides the choice", ClaudeModelFor("chat|c", new Dictionary<string, object> { { "claudeCliModel", "default" } }) == null && ClaudeModelFor("sum|c", new Dictionary<string, object> { { "claudeCliModel", "opus" } }) == "opus");
            // A second opinion on a lecture summary: the notes are added to the page, and a repeat replaces them.
            string course = "review-course";
            app.SaveLecture(course, new Dictionary<string, object> { { "num", 1 }, { "title", "L1" } });
            Directory.CreateDirectory(Path.GetDirectoryName(app.StudyPagePath(course, 1)));
            File.WriteAllText(app.StudyPagePath(course, 1), "<html><body><h1>סיכום</h1><p>שאלה 2: התשובה היא 5</p></body></html>");
            Environment.SetEnvironmentVariable("FAKE_REPLY", "{\"verdict\":\"issues\",\"issues\":[{\"where\":\"שאלה 2\",\"problem\":\"החישוב שגוי\",\"old\":\"התשובה היא 5\",\"new\":\"התשובה היא 7\"},{\"where\":\"שאלה 9\",\"problem\":\"לא ניתן לצטט\",\"old\":\"\",\"new\":\"\"}]}");
            string note = Run(() => app.SecondOpinion(course, 1, "claude"));
            string html = File.ReadAllText(app.StudyPagePath(course, 1));
            check("a reviewer's correction is made in the page itself, quietly", note != null && note.Contains("תיקן") && html.Contains("התשובה היא 7") && !html.Contains("התשובה היא 5") && html.Contains("<h1>סיכום</h1>") && !html.Contains("בדיקה שנייה"));
            check("what could not be quoted stays as a small closed note", html.Contains("הערות לבדיקה") && !html.Contains("<section id=\"second-opinion"));
            Func<Dictionary<string, object>> reviewState = () => Dict(Dict(app.LoadMeta(course), "summaryReviews"), "1") ?? new Dictionary<string, object>();
            check("the review is kept for the lecture card", Str(reviewState(), "state") == "done" && Str(reviewState(), "text").Contains("תיקן"));
            // A reviewer that answers with an explanation where code or a formula stood: that is a note, never a replacement.
            File.WriteAllText(app.StudyPagePath(course, 1), "<html><body><pre><code>for (i = 0; i &lt; realSpins; i++)\n  leftPower *= 10;</code></pre><p>$x^2=4$</p><p>שאלה 3: התשובה היא 8</p></body></html>");
            Environment.SetEnvironmentVariable("FAKE_REPLY", "{\"verdict\":\"issues\",\"issues\":[{\"where\":\"שאלה 3(ב)\",\"problem\":\"חזקה מיותרת\",\"old\":\"leftPower *= 10;\",\"new\":\"אין לחשב חזקה שאינה נחוצה ב-int, אפשר לבצע הזזות בודדות\"},{\"where\":\"שאלה 2\",\"problem\":\"נוסחה\",\"old\":\"x^2=4\",\"new\":\"כאן צריך להופיע ריבוע של שני הצדדים ולא רק של אחד\"},{\"where\":\"שאלה 3\",\"problem\":\"חישוב\",\"old\":\"התשובה היא 8\",\"new\":\"התשובה היא 9\"}]}");
            note = Run(() => app.SecondOpinion(course, 1, "claude"));
            html = File.ReadAllText(app.StudyPagePath(course, 1));
            check("an explanation is never pasted over code or a formula", html.Contains("leftPower *= 10;</code>") && html.Contains("$x^2=4$") && html.Contains("התשובה היא 9") && html.Contains("אין לחשב חזקה"));
            check("Antigravity models: an old saved name is read as its counterpart today",
                AgyCurrentName("gemini-3.8-flash-medium") == "gemini-4-hydrogen-medium" && AgyCurrentName("gemini-4-argon-low") == "gemini-4-neon-low"
                && AgyCurrentName("gemini-4-hydrogen-high") == "gemini-4-hydrogen-high" && AgyCurrentName("bad name; rm") == "");
            check("Antigravity models: only the offered ones are tried, fast ones at low effort",
                string.Join(",", PickAgyModels(new[] { "gemini-4-hydrogen-medium", "gemini-3.8-flash-low", "claude-sonnet-5-5-low" }, new List<string> { "gemini-4-hydrogen-low", "claude-sonnet-5-5-low" }, true)) == "gemini-4-hydrogen-low,claude-sonnet-5-5-low"
                && string.Join(",", PickAgyModels(new[] { "gemini-3.8-flash-low" }, new List<string> { "gemini-pro-orchestrator", "gemini-9-x-high", "gemini-9-x-low" }, false)) == "gemini-9-x-low"
                && string.Join(",", PickAgyModels(new[] { "a-b", "c-d" }, new List<string>(), false)) == "a-b,c-d");
            check("Antigravity models: the list is read from `agy models`",
                string.Join(",", AgyModelsFromOutput("Fetching available models...\ngemini-4-hydrogen-low\tGemini 4 Hydrogen (Low)\nclaude-sonnet-5-5-low\tClaude\n")) == "gemini-4-hydrogen-low,claude-sonnet-5-5-low");
            check("a fix in code that is code is still made", !HitStudent.UnsafeReviewFix("<pre>x = 1;</pre>", 5, "x = 1;", "x = 2; /* תיקון */"));
            // "ok" with nothing checked is not a review.
            Environment.SetEnvironmentVariable("FAKE_REPLY", "{\"verdict\":\"ok\",\"issues\":[]}");
            File.WriteAllText(app.StudyPagePath(course, 1), "<html><body><p>שאלה 2: התשובה היא 7</p></body></html>");
            note = Run(() => app.SecondOpinion(course, 1, "claude"));
            check("an \"ok\" that lists nothing it checked is refused", note.Contains("לא החזיר בדיקה תקינה") && Str(reviewState(), "state") == "failed");
            Environment.SetEnvironmentVariable("FAKE_REPLY", "{\"checked\":[{\"where\":\"שאלה 2\",\"how\":\"חישוב חוזר\"}],\"verdict\":\"ok\",\"issues\":[]}");
            File.WriteAllText(app.StudyPagePath(course, 1), html.Replace("התשובה היא 9", "התשובה היא 9 (בדיקה)"));
            note = Run(() => app.SecondOpinion(course, 1, "claude"));
            html = File.ReadAllText(app.StudyPagePath(course, 1));
            check("a clean check says so and clears the old note", note.Contains("לא מצא טעויות") && !html.Contains("הערות לבדיקה"));
            Environment.SetEnvironmentVariable("FAKE_REPLY", "{\"verdict\":\"issues\",\"issues\":[{\"where\":\"x\",\"problem\":\"y\",\"old\":\"\",\"new\":\"\"}]}");
            note = Run(() => app.SecondOpinion(course, 1, "claude"));
            check("unchanged review reuses cached result", note.Contains("לא מצא טעויות"));            Environment.SetEnvironmentVariable("FAKE_REPLY", null);
            app.codexSignedIn = false; app.geminiSignedOverride = false;
            check("with no other AI the check is skipped, and the card says so", Run(() => app.SecondOpinion(course, 1)) == null && Str(reviewState(), "state") == "skipped");

            // The real thing, when asked for: a tiny question through the ChatGPT subscription that is signed in on this PC.
            string realCodex = Environment.GetEnvironmentVariable("SUMIT_REAL_CODEX");
            if (!string.IsNullOrEmpty(realCodex) && File.Exists(realCodex))
            {
                Environment.SetEnvironmentVariable("SUMIT_CODEX", realCodex);
                Run(() => { var t = app.RefreshBrains(); return t.ContinueWith(_ => 0); });
                check("REAL: ChatGPT is signed in on this PC", app.codexSignedIn);
                var real = Run(() => app.HelperCallCli("openai", "Answer with one word.", new List<Tuple<string, string>> { Tuple.Create("user", "Reply with exactly one word: ok") }));
                check("REAL: ChatGPT answers through the subscription", !real.Error && real.Text.ToLowerInvariant().Contains("ok"));
            }
            // The same for Gemini through Antigravity, when it is signed in on this PC (SUMIT_REAL_AGY=1).
            if (Environment.GetEnvironmentVariable("SUMIT_REAL_AGY") == "1")
            {
                Environment.SetEnvironmentVariable("SUMIT_AGY", null);
                var realAgy = Run(() => app.HelperCallCli("gemini", "Answer with one word.", new List<Tuple<string, string>> { Tuple.Create("user", "Reply with exactly one word: ok") }));
                check("REAL: Gemini answers through the Google account (Antigravity)", !realAgy.Error && realAgy.Text.ToLowerInvariant().Contains("ok"));
            }
        }
        finally
        {
            foreach (string v in new[] { "SUMIT_CODEX", "SUMIT_AGY", "FAKE_AGY_LOGIN", "FAKE_FAIL", "FAKE_REPLY", "FAKE_LOGIN", "FAKE_LOGIN_FLAG" }) Environment.SetEnvironmentVariable(v, null);
        }
    }
}
