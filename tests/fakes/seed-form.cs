// A small classic Windows program for the test of desktop control. It never takes the focus.
using System; using System.IO; using System.Windows.Forms;
class Quiet : Form { protected override bool ShowWithoutActivation { get { return true; } } protected override CreateParams CreateParams { get { var p = base.CreateParams; p.ExStyle |= 0x08000000; return p; } } }
static class P { [STAThread] static void Main(string[] a) {
  var f = new Quiet { Text = "Seed form", Width = 320, Height = 220, StartPosition = FormStartPosition.Manual, Left = 40, Top = 40 };
  var l = new Label { Text = "Name", Top = 5, Left = 10 };
  var t = new TextBox { AccessibleName = "Plant name", Text = "Aster", Top = 30, Left = 10, Width = 200 };
  var p = new TextBox { AccessibleName = "Secret code", UseSystemPasswordChar = true, Text = "hunter-seed", Top = 60, Left = 10, Width = 200 };
  var b = new Button { Text = "Save plant", Top = 95, Left = 10, Width = 120 };
  var m = new Button { Text = "Ask first", Top = 130, Left = 10, Width = 120 };
  b.Click += (s, e) => File.WriteAllText(a[0], t.Text);
  m.Click += (s, e) => System.Threading.Thread.Sleep(20000);
  f.Controls.AddRange(new Control[] { l, t, p, b, m }); Application.Run(f);
} }
