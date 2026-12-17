// it-manual.js - IT v1.4 language reference, embedded so the IDE ships with
// its own docs and Help > IT Language Reference always works.
// Generated from it/it-lang.txt; keep them in sync.

export const IT_MANUAL = `
==================================================================
THE IT LANGUAGE — COMPLETE KEYWORD REFERENCE v1.4
Every keyword, signature, full explanation, and a runnable example.
=================================================================

------------------------------------------------------------------
CHANGE IN v1.4
------------------------------------------------------------------
  v1.4 adds one keyword and closes three gaps in v1.3.
  - THAN is a new keyword (§4.45). It is an OPTIONAL suffix after
    IS, LESS and MORE. Readability only: the token changes nothing
    at runtime. The keyword count goes from 44 to 45.
  - §3 now defines whitespace-only lines. v1.3 said "blank" but
    never said whether a line of spaces counts.
  - §2 now says that a comment at a different indentation does NOT
    end a chain, because comments are removed before chaining.
  - §4.13 now says ASK re-prompts on each invalid line, and what it
    does at end of input.
  - §4.36 and §4.39 now define NEXT and RETURN inside a RUN
    subroutine, relative to the caller's loops.
  The v1.3 sections listed below are kept as they were.


------------------------------------------------------------------
CHANGE IN v1.3
------------------------------------------------------------------
  v1.3 fixes mistakes in the manual. The language itself does not
  change.
  - §1 now says 44 keywords and lists all of them. Older versions
    said 32 but also documented WAIT. That made 33 keywords before
    the expansion pack.
  - The PLACEHOLDER LEGEND now gives the full VAL and COUNT
    grammar. AT SLOT is part of both (§4.40).
  - §4.3 now explains why its chain example is correct, and it
    adds the chained counter-example.
  - §4.19 now gives the correct spelling for "greater or equal".
  - §3 has six new fault rows: MOD, COLOR, BAR, HIDE/SHOW, RUN
    and AT.
  - §4.38 now defines the RUN nesting limit.
  - Every section now uses shorter sentences and plainer words.
    The amount of detail is the same.

------------------------------------------------------------------
CHANGE IN v1.2
------------------------------------------------------------------
  MINUS (v1.1) is renamed to M. Same semantics, shorter token.
  v1.2 also tightened the chain rules (§2) and added three
  runtime faults to §3.

------------------------------------------------------------------
PLACEHOLDER LEGEND
------------------------------------------------------------------
  SLOT    IT or ITn
  NUM     [M] digits   (e.g.  5  or  M 5  — the M must be a
                        standalone token, so  M5  is a syntax
                        error)
  VAL     NUM, SLOT, AT SLOT, or a single RANDNO clause
  COUNT   NUM, SLOT, or AT SLOT
  CMPOP   (IS|LESS|MORE) [THAN].  THAN is optional and changes
          nothing. Write it if the line reads better.
  TEXT    rest of line, verbatim — may contain any printable
          character, including these:
          : ; ! = - ( ) [ ] " ' + * / < > , .
          A TEXT argument is never parsed for keywords, M, or
          punctuation, so the characters above have no special
          meaning inside it.

  VAL is a value you can calculate with. COUNT is a value used as
  a size or a bound. A COUNT cannot be a RANDNO clause: a random
  loop count or a random size would make a program hard to reason
  about. RANDNO therefore works only inside a VAL.

------------------------------------------------------------------
GLOBAL RULES
------------------------------------------------------------------
  - One command per source line. Four spaces per indent level.
    Tabs are syntax errors. The parser must accept at least 32
    levels of nesting.
  - Blank and comment lines are ignored, and they do not change
    indentation. A "blank" line is any line that is empty or that
    contains only spaces. Trailing spaces on a code line are
    ignored too, and a space-only line is never a syntax error,
    even in the middle of a block.
  - A comment starts with # as the first non-space character.
    Comments are whole-line only, so a # after code on the same
    line is TEXT or an error, never a comment.
  - Uninitialized ITn reads as 0. IT with no number means IT1.
  - Every slot is global. The main script and every button handler
    share one namespace. A handler that writes IT5 writes the same
    IT5 that the main script reads.
  - Syntax uses words only. Punctuation is not part of syntax.
  - Text arguments are DATA. They may contain any printable
    character, including the M token and words that look like
    keywords. SAY TO THE MOON prints "TO THE MOON".
  - All values are signed integers, 64-bit or larger. There are
    no floats, strings or booleans. Do not depend on what happens
    when a result is too large for the runtime's integer width.
  - Numbers print in decimal, with M for negatives:
      -5  →  "M 5"       0  →  "0"       42  →  "42"
    The output copies the literal syntax and never uses a hyphen.

==================================================================
1  THE 45 KEYWORDS
==================================================================
  The core language has 33 keywords. Expansion Pack 1 adds 11.
  v1.4 adds THAN. 33 + 11 + 1 = 45. The index at the end lists
  all of them.

  Core (33):
    IT  SET  M  LITERAL  TO  RANDIT  RANDNO
    ADD  SUB  MULTI  DIV
    SAY  ASK  BEEP  WAIT
    IF  ELIF  ELSE  IS  LESS  MORE  NOT
    LOOP  STOP
    WIN  POS  SIZE  CLOSE  ROW
    TEXT  BAR  BOX  BTN

  Expansion Pack 1 (11):
    MOD
    CLEAR  ASKKEY
    NEXT
    MARK  RUN  RETURN
    AT
    HIDE  SHOW  COLOR

  v1.4 (1):
    THAN

  Not every keyword is a command you can run on its own line. M,
  TO, LITERAL, IS, LESS, MORE, NOT and THAN are parts of a line.
  They are still keywords, because the parser reserves them.

==================================================================
2  CHAIN SEMANTICS (ADD / SUB / MULTI / DIV only)
==================================================================
  In simple words: two math lines that sit next to each other and
  change the same slot merge into ONE calculation. The merged
  calculation follows normal math order (PEMDAS), not line order.

  Definition: two math commands form a chain iff
    (a) they are consecutive source lines after blank and comment
        lines are removed,
    (b) they are at the same indentation level, and
    (c) they target the same IT slot.
  A chain is the maximal run satisfying (a)-(c).

  Note on (a): blank and comment lines are removed BEFORE the
  chain is built, so a comment at a different indentation level
  still does not break a chain. Only real commands break one.

  Evaluation:
    1. At chain start, snapshot V0 = current target value. Evaluate
       each operand exactly once, in source order. A SLOT reads its
       value. A RANDNO draws one number. AT reads the slot it
       points to.
    2. Build the expression  V0 op1 a1 op2 a2 … opn an.
    3. Apply standard PEMDAS: MULTI and DIV bind tighter than
       ADD and SUB; equal precedence associates left-to-right.
    4. Write the single result to the target slot.

  Chain terminators:
    - Any non-math command (SET, SAY, IF, LOOP, …).
    - A math command with a different target.
    - A change of indentation level (dedent or extra indent).
    - End of program or end of enclosing block.
  MOD is not a chain operator. A MOD line ends any open chain, and
  the line after MOD starts a new chain (§4.34).

  Consequence: chained math does NOT leave intermediate values in
  the slot. Only the final result is written. Division inside a
  chain truncates toward zero at the moment the DIV operator is
  reduced.

  Example — line order matters:
    SET IT1 10
    ADD IT1 3
    MULTI IT1 4
    SAY IT1
    # one chain: 10 + (3 * 4) → prints 22

    SET IT1 10
    ADD IT1 3
    SAY IT1
    MULTI IT1 4
    SAY IT1
    # SAY ends the chain: prints 13, then 52

  Workaround — no parentheses exist. For (V0 + 3) * 4, break the
  chain or use a second slot:
    SET IT1 10
    ADD IT1 3
    SET IT2 IT1
    MULTI IT2 4
    SET IT1 IT2
    # IT1 = (10 + 3) * 4 = 52

  Watch out:
    - Inserting a SAY between two math lines changes the result.
      Do not add debug prints inside a math chain by accident.
    - A comment line does NOT split a chain. Comments are ignored.
    - DIV truncation follows reduction order. 7 DIV 2 MULTI 2
      reduces left-to-right as (7 DIV 2) * 2 = 3 * 2 = 6.

==================================================================
3  RUNTIME FAULTS AND SYNTAX ERRORS
==================================================================
  Exit codes: 0 = normal end or STOP, 1 = runtime fault,
  2 = syntax error.

  Divisions and ranges:
  Division by zero (DIV)                    → fault, exit 1
  Modulo by zero (MOD)                      → fault, exit 1

  Windows and widgets:
  SIZE with width or height < 1             → fault, exit 1
  Bad window handle (POS/SIZE/CLOSE/HIDE/SHOW) → fault, exit 1
  Widget command with no active window      → fault, exit 1
  BAR with MAX < 1                          → fault, exit 1
  COLOR with a value outside 1-7            → fault, exit 1

  Control flow and memory:
  RUN with no matching MARK                 → fault, exit 1
  RUN nested more than 32 levels deep       → fault, exit 1
  AT whose stored slot number is < 1        → fault, exit 1

  Syntax errors:
  M not followed by a digit token           → syntax error, exit 2
  Tab character in indentation              → syntax error, exit 2
  Unknown keyword / wrong arity             → syntax error, exit 2

  Non-fatal input error:
  ASK on non-numeric input                  → prints INVALID NUMBER,
                                              re-prompts
  ASK at end of input (EOF)                 → stores 0 and continues

  A whitespace-only line is blank, never an error (§ GLOBAL RULES).

  Faults print a message such as RUNTIME FAULT DIVISION BY ZERO,
  then halt with exit code 1. The message name follows the fault,
  e.g. RUNTIME FAULT BAD COLOR, RUNTIME FAULT UNKNOWN MARK.

  Syntax errors are detected BEFORE execution; a program either
  parses completely or does not run.

==================================================================
4  KEYWORDS IN DETAIL
==================================================================


==================================================================
4.1  ITn / IT — numbered memory slots
==================================================================
  Signature: IT or ITn

  In simple words: an IT slot is a numbered box that holds one
  integer. The language has no variable names. All state lives in
  slots IT1, IT2, IT3, … IT9999 and beyond.

  The bare token IT is an alias for IT1, so the most-used slot has
  a short spelling. Uninitialized slots read as 0, so you never
  need to zero a slot before use.

  Slots are GLOBAL. The main script and every button handler share
  the same namespace. A handler that writes IT5 changes the IT5
  that the main script sees. This is how a button changes program
  state: there is no other channel.

  By convention:
    IT1-IT99      program state
    IT100-IT999   handler scratch space
    IT1000+       long-lived values you do not want overwritten

  Related: SET, all math keywords, all comparison keywords, AT.

  Example:
    SET IT1 42
    SET IT2 IT1
    SAY IT2
    # prints 42


==================================================================
4.2  SET — assign a value to a slot
==================================================================
  Signature: SET SLOT VAL

  SET overwrites the target slot with one VAL: a literal, another
  slot, AT SLOT, or an inline RANDNO clause.

  SET always begins a fresh chain. If a chain on the target slot
  was still open, SET commits it first, then writes. So a SET line
  never continues a calculation.

  SET copies the number. Slots hold numbers, not links, so after
  SET the two slots are independent. The target slot keeps its old
  value only if the line does not run.

  Related: RANDIT (dedicated randomisation), M (signed literals),
  AT (indirect read).

  Example:
    SET IT1 100
    SET IT2 IT1
    SET IT3 RANDNO 1 TO 6
    SET IT4 M 2
    SAY IT4
    # prints M 2


==================================================================
4.3  M — negative literal prefix
==================================================================
  Signature: M digits   (the M and the digits are separate tokens;
                         write  M 5  not  M5)

  M is NOT an operator. It is a lexical prefix. It turns the digit
  sequence that follows into a negative integer literal.

  M may appear wherever NUM may appear: in SET, in a math operand,
  in RANDIT/RANDNO bounds, in a comparison side, and in POS/SIZE.

  Because M is a prefix, it cannot precede a slot. To negate an
  existing slot value, multiply by -1:
    MULTI ITn M 1
  To negate a RANDNO on the fly, seed a slot first or compute the
  difference from a midpoint.

  When printed, a negative number renders as M followed by the
  digits, mirroring the input syntax.

  Related: SET, ADD, SUB, MULTI, POS.

  Example:
    SET IT1 M 5
    SAY IT1
    ADD IT1 10
    SAY IT1
    MULTI IT1 M 1
    SAY IT1
    # prints  M 5  /  5  /  M 5

  Why this example is correct: each SAY ends the chain (§2). ADD
  is therefore a one-line chain of its own, and MULTI is another.
  Without the SAY lines the two math lines would chain:
    SET IT1 M 5
    ADD IT1 10
    MULTI IT1 M 1
    SAY IT1
    # prints M 15, because -5 + (10 * -1) = -15
  This is the clearest example of why chains need care.


==================================================================
4.4  LITERAL — force verbatim text instead of dereference
==================================================================
  Signature: LITERAL TEXT   (only inside SAY and TEXT)

  A bare single ITn token passed to SAY or TEXT is automatically
  dereferenced — SAY IT1 prints the number. LITERAL suppresses
  that dereference and prints the token itself.

  LITERAL is optional and is consumed as the first token only when
  it comes immediately after SAY or TEXT. It has no meaning in ASK,
  WIN, BTN, or anywhere else — those keywords take their text
  argument verbatim regardless.

  Watch out: LITERAL only affects a single ITn token. Text with
  more than one token is always printed verbatim, so LITERAL has
  nothing to change there.

  Related: SAY, TEXT.

  Example:
    SET IT1 42
    SAY IT1
    SAY LITERAL IT1
    # prints  42  /  IT1


==================================================================
4.5  TO — inclusive range separator
==================================================================
  Signature: appears only inside RANDIT and RANDNO

  TO separates the minimum and maximum bounds of a random range.
  Both bounds are inclusive. Each bound may be a literal or a slot.

  If MIN > MAX the bounds are silently swapped, so
  RANDIT IT1 10 TO 1 gives the same range as 1 TO 10.

  Related: RANDIT, RANDNO.

  Example:
    RANDIT IT1 1 TO 100
    ADD IT1 RANDNO 10 TO 20


==================================================================
4.6  RANDIT — write a random integer into a slot
==================================================================
  Signature: RANDIT SLOT COUNT TO COUNT

  Draws a uniformly distributed integer in [MIN, MAX] and stores
  it directly into SLOT, overwriting the previous value. Each
  bound is evaluated once, at the moment RANDIT runs.

  RANDIT is a statement, not an expression. You cannot use it
  inside arithmetic. Use RANDNO for that.

  A RANDIT line is not a chain and does not take part in one.

  Related: RANDNO, SET, TO.

  Example:
    RANDIT IT1 1 TO 6
    RANDIT IT2 10 TO 99
    RANDIT IT3 IT1 TO IT2


==================================================================
4.7  RANDNO — inline random integer
==================================================================
  Signature: RANDNO COUNT TO COUNT

  Like RANDIT, but returns a value instead of storing it. Use it
  anywhere a VAL is accepted: inside math operands, in SET, on both
  sides of a comparison, and in SAY/TEXT.

  Each RANDNO occurrence is evaluated exactly ONCE, at the moment
  its enclosing statement begins. In a chained math expression the
  draw happens at chain start (§2): one number, not one per
  operator.

  Watch out: RANDNO is a VAL, not a COUNT. It cannot be a range
  bound, a LOOP count, or a WAIT count.

  Related: RANDIT, §2 chain semantics, TO.

  Example:
    ADD IT1 RANDNO 1 TO 20
    SET IT2 RANDNO 5 TO 15
    IF RANDNO 1 TO 6 MORE 4
        SAY LUCKY ROLL


==================================================================
4.8  ADD — addition
==================================================================
  Signature: ADD SLOT VAL

  Adds VAL to SLOT. Consecutive math lines on the same target chain
  into one PEMDAS expression, so an ADD can appear mid-chain and
  still lose to a later MULTI or DIV.

  One ADD line on its own is the simplest case: the slot grows by
  VAL. Two ADD lines are V0 + a + b, in source order.

  Related: SUB, MULTI, DIV, AT, §2.

  Example:
    SET IT1 10
    ADD IT1 5
    ADD IT1 IT2
    ADD IT1 RANDNO 1 TO 3


==================================================================
4.9  SUB — subtraction
==================================================================
  Signature: SUB SLOT VAL

  Subtracts VAL from SLOT. Equal-precedence operators go left to
  right, so two consecutive SUBs apply in source order:
    SUB IT1 3
    SUB IT1 2
  reduces to IT1 - 3 - 2, never IT1 - (3 - 2).

  Passing a negative VAL (M 2) subtracts a negative, which adds.

  Related: ADD, M, §2.

  Example:
    SET IT1 10
    SUB IT1 3
    SUB IT1 M 2
    SUB IT1 IT2
    # IT1 = 10 - 3 - (-2) - IT2 = 9 - IT2


==================================================================
4.10  MULTI — multiplication
==================================================================
  Signature: MULTI SLOT VAL

  Multiplies SLOT by VAL. MULTI binds tighter than ADD and SUB, so
  inside a chain it groups with the operand that follows it:
    ADD IT1 3
    MULTI IT1 4
  evaluates as  V0 + (3 * 4), not  (V0 + 3) * 4.

  MULTI and DIV share one precedence level and go left to right.

  Related: DIV, §2.

  Example:
    SET IT1 5
    MULTI IT1 3
    # IT1 = 15


==================================================================
4.11  DIV — integer division
==================================================================
  Signature: DIV SLOT VAL

  Divides SLOT by VAL and truncates TOWARD ZERO. This differs from
  Python's floor division for negatives: M 7 DIV 2 is M 3, not M 4.

  Division by zero is a runtime fault. The runtime prints
  RUNTIME FAULT DIVISION BY ZERO and exits 1. Uninitialized slots
  read as 0, so always guard a divisor slot you have not set.

  Inside a chain, DIV truncates when the operator is reduced, so
  7 DIV 2 MULTI 2 evaluates to 6, not 7.

  Related: MULTI, §2, §3.

  Example:
    SET IT1 7
    DIV IT1 2
    MULTI IT1 2
    # IT1 = 6

    SET IT2 100
    IF IT3 IS 0
        SAY CANNOT DIVIDE BY ZERO
    ELSE
        DIV IT2 IT3


==================================================================
4.12  SAY — print to the console
==================================================================
  Signature: SAY [LITERAL] TEXT

  A bare single VAL token — a NUM, a SLOT, AT SLOT, or a single
  RANDNO clause — is dereferenced and printed. Anything else is
  printed verbatim. LITERAL forces verbatim even for a single ITn
  token.

  SAY with no argument prints a blank line. Negative numbers print
  as M digits (M 5), never a hyphen.

  Watch out: SAY does not substitute values into longer text. In
  SAY THE SCORE IS IT1 the line prints the words "THE SCORE IS
  IT1", not the number. To show a label and a live number, print
  two lines, or use a window TEXT widget (§4.29).

  Related: LITERAL, ASK, TEXT.

  Example:
    SET IT1 42
    SAY IT1
    SAY THE SCORE IS IT1
    SAY LITERAL IT1
    SAY
    # prints  42  /  THE SCORE IS IT1  /  IT1  /  (blank)


==================================================================
4.13  ASK — read an integer from the console
==================================================================
  Signature: ASK SLOT [TEXT]

  Prints the optional prompt, reads one line, strips surrounding
  whitespace, and parses it as an optionally signed decimal
  integer. A leading hyphen typed by the user is DATA, not syntax,
  so it is accepted.

  Invalid input (text, floats, an empty line) prints INVALID
  NUMBER and re-prompts. End of input (EOF) stores 0 and
  continues, so redirected scripts never hang.

  Each invalid line gets its own INVALID NUMBER line and prompt
  again; the prompt is printed again before every re-read.

  Watch out: the parser accepts a hyphen, not M. A value that the
  program printed as M 5 must be typed as -5.

  Related: SAY, ASKKEY.

  Example:
    ASK IT1 ENTER YOUR GUESS
    ASK IT2 HOW MANY ROUNDS


==================================================================
4.14  BEEP — short audio tone
==================================================================
  Signature: BEEP

  Emits a short retro beep. The call does not block and the
  program keeps running. If the audio subsystem is unavailable the
  command is silently ignored.

  BEEP is useful as feedback for button handlers and error paths.

  Related: BTN.

  Example:
    BEEP
    SET IT1 1
    BEEP


==================================================================
4.15  IF — open a conditional block
==================================================================
  Signature: IF VAL [NOT] (IS|LESS|MORE) VAL

  Evaluates the comparison. NOT negates the whole comparison and
  sits between the left operand and the operator. Both sides take
  the full VAL grammar, so slot-to-slot and RANDNO comparisons are
  legal.

  The IF line ends any open chain on the target slots. One or more
  indented lines follow; they run only when the comparison is true.

  There is no AND/OR. Nest IFs to express conjunction.

  Related: ELIF, ELSE, IS, LESS, MORE, NOT.

  Example:
    IF IT1 IS 10
        SAY TEN


==================================================================
4.16  ELIF — chained conditional branch
==================================================================
  Signature: ELIF VAL [NOT] (IS|LESS|MORE) VAL

  ELIF runs only if every earlier IF/ELIF in the same group failed.
  It must align (same indent) with its IF. The group is checked top
  to bottom and the first match wins.

  Related: IF, ELSE.

  Example:
    IF IT1 MORE 80
        SAY HIGH
    ELIF IT1 MORE 40
        SAY MODERATE
    ELSE
        SAY LOW


==================================================================
4.17  ELSE — fallback branch
==================================================================
  Signature: ELSE

  Optional last branch of an IF group. Runs only when every prior
  condition failed. Must align with its IF. ELSE takes no condition
  and no arguments.

  Related: IF, ELIF.

  Example:
    IF IT1 IS 0
        SAY EMPTY
    ELSE
        SAY NOT EMPTY


==================================================================
4.18  IS — equality comparison
==================================================================
  Signature: <left> [NOT] IS [THAN] <right>

  True iff both sides evaluate to the same integer. Usable inside
  IF and ELIF only. Either side may be a literal, a slot, AT SLOT,
  or a RANDNO clause.

  THAN is optional after IS and is only there to read better
  (§4.45). IF IT1 IS THAN 10 means exactly IF IT1 IS 10.

  Related: LESS, MORE, NOT, THAN.

  Example:
    IF IT1 IS IT2
        SAY MATCH
    IF IT1 IS THAN IT2
        SAY MATCH
    IF RANDNO 1 TO 6 IS 6
        SAY SIX


==================================================================
4.19  LESS — strictly less than
==================================================================
  Signature: <left> [NOT] LESS [THAN] <right>

  True iff left < right. There is no ≤ operator in the language.

  To test "greater or equal" (>=), negate LESS with NOT:
    IF A NOT LESS B        means  A >= B
  Do not use IS NOT for this test. IS NOT means "not equal"
  (§4.21). The same rule gives "less or equal":
    IF A NOT MORE B        means  A <= B

  THAN is optional after LESS. IF A LESS THAN B means exactly
  IF A LESS B.

  Related: MORE, IS, NOT, THAN, §4.21.

  Example:
    IF IT2 LESS 20
        SAY LOW OXYGEN
    IF IT2 LESS THAN 20
        SAY LOW OXYGEN
    IF IT2 NOT LESS 20
        SAY AT LEAST 20


==================================================================
4.20  MORE — strictly greater than
==================================================================
  Signature: <left> [NOT] MORE [THAN] <right>

  True iff left > right. Mirror of LESS. There is no ≥ operator;
  use NOT LESS (§4.19).

  THAN is optional after MORE. IF A MORE THAN B means exactly
  IF A MORE B.

  Related: LESS, IS, NOT, THAN.

  Example:
    IF IT5 MORE 99
        SAY RICH
    IF IT5 MORE THAN 99
        SAY RICH


==================================================================
4.21  NOT — negate a comparison
==================================================================
  Signature: <left> NOT (IS|LESS|MORE) [THAN] <right>

  Optional keyword positioned between the left operand and the
  operator. It inverts the result of the comparison.

    A IS NOT B        means  A != B
    A NOT LESS B      means  A >= B
    A NOT MORE B      means  A <= B
    A NOT LESS THAN B means  A >= B  (THAN adds nothing)

  NOT must come BEFORE the operator, and THAN must come after it.
  Write A NOT LESS THAN B, never A NOT THAN LESS B.

  NOT is a comparison modifier. It is not a general "not true"
  operator, and it does not belong on its own line.

  Related: IS, LESS, MORE, THAN.

  Example:
    IF IT1 IS NOT 10
        SAY NOT TEN
    IF IT2 NOT LESS IT3
        SAY IT2 NOT LESS THAN IT3


==================================================================
4.22  LOOP — repeat an indented block
==================================================================
  Signature: LOOP COUNT

  Repeats its indented block COUNT times. COUNT is evaluated ONCE
  at loop entry; changing the counter slot inside the body does
  not change the iteration count.

  COUNT ≤ 0 runs zero iterations. That is not an error; nothing
  happens.

  Loops do not expose a counter. If you need one, keep your own
  with ADD on a dedicated slot.

  A LOOP line ends any open math chain before the first iteration.

  Related: STOP, NEXT.

  Example:
    LOOP 3
        SAY TICK

    SET IT1 5
    LOOP IT1
        SUB IT1 1
    # runs 5 times; IT1 ends at 0


==================================================================
4.23  STOP — context-sensitive halt
==================================================================
  Signature: STOP

  STOP does one of two things, depending on where it is:
    - Inside a LOOP, it breaks the innermost loop only. Execution
      continues on the line after the loop block.
    - Outside any loop, it ends the whole program. All windows
      close and the exit code is 0.

  In a BTN handler, a STOP outside any loop ends the entire
  program, not just the handler. That is usually a surprise the
  first time. To leave a handler early and keep the program alive,
  put the STOP inside a LOOP and break that loop, or use RETURN
  from a subroutine.

  Related: LOOP, NEXT, RETURN.

  Example:
    LOOP 10
        ADD IT1 1
        IF IT1 IS 5
            SAY EARLY EXIT
            STOP
    # reaches here with IT1 = 5

    SAY ABORTING
    STOP
    SAY NEVER REACHED


==================================================================
4.24  WIN — create a window
==================================================================
  Signature: WIN SLOT TEXT

  Creates a floating window titled TEXT, stores an integer handle
  in SLOT, and makes that window the ACTIVE target for later POS,
  SIZE, ROW, TEXT, BAR, BOX, BTN and COLOR lines.

  Handles start at 1. Uninitialized slots hold 0, which means "no
  window". A handle that is not live to any window is a runtime
  fault (RUNTIME FAULT BAD HANDLE).

  A slot can hold only one handle. If you overwrite a handle slot
  you lose the only way to close that window, so give each window
  its own slot.

  Related: POS, SIZE, CLOSE, HIDE, SHOW, §5 widgets.

  Example:
    WIN IT90 MAIN PANEL
    POS 40 40
    SIZE 320 240


==================================================================
4.25  POS — position the active window
==================================================================
  Signature: POS X Y

  Sets the screen position of the active window, in pixels. Both
  arguments are COUNTs and may carry M for negatives, so a window
  can sit partly or fully off-screen.

  POS needs an active window. Without one it is a runtime fault
  (RUNTIME FAULT BAD HANDLE).

  Related: WIN, SIZE.

  Example:
    POS 40 40
    POS M 20 10


==================================================================
4.26  SIZE — resize the active window
==================================================================
  Signature: SIZE W H

  Sets the width and height of the active window, in pixels. Both
  values must be 1 or more. A smaller value is a runtime fault
  (RUNTIME FAULT BAD SIZE).

  SIZE needs an active window.

  Related: WIN, POS.

  Example:
    SIZE 400 300
    SIZE 240 160


==================================================================
4.27  CLOSE — close a window
==================================================================
  Signature: CLOSE [SLOT]

  Closes the window whose handle is in SLOT, or the ACTIVE window
  when SLOT is omitted. Closing a window that is already closed,
  or that never existed, is a runtime fault (RUNTIME FAULT BAD
  HANDLE).

  After the active window closes, the most recently created still-
  open window becomes active. If none remain there is no active
  window, and the next widget command is a fault.

  There is no keyword that tests a handle. Keep track of which
  windows are open in your own slots, or close each window only
  once.

  Related: WIN, HIDE, SHOW.

  Example:
    CLOSE IT90
    CLOSE


==================================================================
4.28  ROW — horizontal layout group
==================================================================
  Signature: ROW followed by an indented child block

  The default container stacks children vertically, top-to-bottom.
  ROW overrides that for its indented children and arranges them
  left-to-right in one horizontal band. ROWs nest: a ROW inside a
  ROW builds a horizontal group inside a horizontal group.

  Legal children: TEXT, BAR, BOX, BTN, ROW. The group ends when the
  indentation goes back to the parent level.

  ROW needs an active window.

  Related: TEXT, BAR, BOX, BTN.

  Example:
    ROW
        TEXT GOLD:
        TEXT IT1
        TEXT SILVER:
        TEXT IT2


==================================================================
4.29  TEXT — static or live text widget
==================================================================
  Signature: TEXT [LITERAL] TEXT

  The binding rule is the same as SAY. A bare single ITn token
  produces a LIVE readout that re-renders whenever the slot
  changes. Anything else prints as static text. LITERAL forces
  static text even for a single ITn token.

  This is the only way to show a label and a changing number near
  each other, because SAY cannot insert a value into a sentence.

  TEXT needs an active window.

  Related: LITERAL, SAY, ROW, BAR.

  Example:
    TEXT STATIC LABEL
    TEXT IT1
    TEXT LITERAL IT1


==================================================================
4.30  BAR — live progress bar
==================================================================
  Signature: BAR SLOT MAX

  Renders SLOT out of MAX and refreshes automatically whenever the
  slot changes. MAX must be 1 or more; a smaller value is a
  runtime fault (RUNTIME FAULT BAD BAR MAX).

  The display is clamped to [0, MAX]. The slot itself is not
  touched: if the value is 130 of 100 the bar shows full and the
  slot stays 130.

  BAR needs an active window.

  Related: TEXT, BOX, ROW, COLOR.

  Example:
    BAR IT2 100
    BAR IT3 250


==================================================================
4.31  BOX — two-way numeric input field
==================================================================
  Signature: BOX SLOT

  Displays the slot's value and lets the user type a new integer.
  A valid entry writes the slot. An invalid entry reverts when the
  field loses focus. A change made from code updates the field at
  once.

  BOX has no minimum or maximum. The user can type any integer the
  runtime accepts.

  BOX needs an active window.

  Related: TEXT, BAR.

  Example:
    BOX IT1
    BOX IT30


==================================================================
4.32  BTN — clickable button with a handler
==================================================================
  Signature: BTN TEXT followed by an indented handler block

  Renders a button labeled TEXT. A click runs the indented handler
  as an atomic sub-script. The handler shares the global IT slots
  with the main script.

  Handlers may contain IF, LOOP, STOP, RUN, window commands and
  widget commands. A handler runs to the end of its block and then
  returns control to the main script.

  STOP rules inside a handler:
    - STOP outside any loop ends the whole program.
    - STOP inside a loop breaks that loop; the handler continues.
  This follows §4.23: STOP is about the loop, not about the
  handler.

  BTN needs an active window.

  Related: BEEP, CLOSE, STOP, HIDE, SHOW.

  Example:
    BTN BOOST
        ADD IT1 10
        BEEP
        IF IT1 MORE 100
            SET IT1 100


==================================================================
4.33  WAIT — pause execution
==================================================================
  Signature: WAIT COUNT

  Suspends the program for COUNT seconds before the next line.
  COUNT may be a literal, a slot, or AT SLOT.

  If COUNT is 0 or negative, the command does nothing and the next
  line runs at once. There is no maximum wait time.

  The IT runtime is single-threaded, so WAIT freezes the whole
  interpreter. While it waits, the active window does not respond;
  clicks are queued and handled after the pause.

  WAIT is a non-math command, so it ends any open math chain (§2)
  before the pause begins.

  Watch out: a long WAIT in a button handler locks the window. Use
  short pauses, and let the loop do the timing.

  Related: LOOP (for repeated pauses), BTN (for handler delays).

  Example:
    SAY PREPARING SYSTEM
    WAIT 3
    SAY SYSTEM READY

    # Pausing inside a loop
    SET IT1 5
    LOOP 3
        SAY TICK
        WAIT IT1
        SUB IT1 1


==================================================================
IT LANGUAGE — EXPANSION PACK 1 (11 NEW KEYWORDS)
==================================================================

==================================================================
1. MATH ADDITIONS
==================================================================

------------------------------------------------------------------
4.34  MOD — modulo remainder
------------------------------------------------------------------
  Signature: MOD SLOT VAL

  Calculates the remainder of dividing SLOT by VAL. It truncates
  toward zero, the same way DIV does.

  In simple words: MOD answers "what is left over?". 17 MOD 5 is
  2, because 5 fits into 17 three times and 2 is left.

  The sign of the result follows the dividend (the left side).
  So M 7 MOD 2 is M 1, and 7 MOD M 2 is 1.

  MOD is not a chain operator (§2). A MOD line ends any open chain,
  and the line after MOD starts a new chain.

  This keyword is the usual way to test even or odd, and to wrap a
  value (a clock that resets after 12). Modulo by zero is a
  runtime fault: RUNTIME FAULT MODULO BY ZERO, exit 1.

  Related: DIV, SET, IF.

  Example:
    SET IT1 17
    MOD IT1 5
    SAY IT1
    # prints 2

    # Check if IT2 is even
    SET IT2 10
    MOD IT2 2
    IF IT2 IS 0
        SAY IT IS EVEN


==================================================================
2. CONSOLE ADDITIONS
==================================================================

------------------------------------------------------------------
4.35  CLEAR — wipe the console
------------------------------------------------------------------
  Signature: CLEAR

  Removes all earlier text from the console output, so the next
  line starts on a blank screen. CLEAR does not touch windows and
  does not change any ITn slot.

  This is the main tool for text screens that redraw each turn.

  Related: SAY, ASKKEY.

  Example:
    SAY YOU ENTER THE DARK CAVE
    ASK IT1 PRESS 1 TO CONTINUE
    CLEAR
    SAY A GOBLIN ATTACKS


==================================================================
3. CONTROL FLOW ADDITIONS
==================================================================

------------------------------------------------------------------
4.36  NEXT — skip to the next loop iteration
------------------------------------------------------------------
  Signature: NEXT

  Jumps to the end of the current LOOP block and starts the next
  iteration at once. It is the opposite of STOP, which breaks the
  loop completely.

  Outside a loop, NEXT does nothing.

  Inside a subroutine called by RUN: NEXT acts on the loops of the
  subroutine it is written in. It does NOT skip the caller's loop.
  If a RUN is the last line of a loop body and the subroutine
  ends, control returns to the caller and the caller's loop
  continues normally. NEXT never crosses a RETURN.

  Related: LOOP, STOP.

  Example:
    LOOP 5
        RANDIT IT1 1 TO 10
        IF IT1 LESS 5
            NEXT
        SAY BIG NUMBER FOUND
        SAY IT1
    # Only prints numbers 5 or higher


------------------------------------------------------------------
4.37  MARK — define a jump target
------------------------------------------------------------------
  Signature: MARK TEXT

  Creates a named label in the code. Normal top-to-bottom execution
  treats the MARK line as nothing and moves to the next line.

  Use MARK to name the start of a subroutine that RUN can call.
  The name is the rest of the line, so keep it short and unique.
  Matching is exact and case-sensitive.

  The lines after a MARK are ordinary lines. If the main script
  reaches them, they run. Put subroutines after a STOP or at the
  end of the file, or the script will fall into them.

  Related: RUN, RETURN.

  Example:
    SAY START
    STOP

    MARK CALCULATE_TAX
    MULTI IT1 15
    DIV IT1 100
    ADD IT5 IT1
    RETURN


------------------------------------------------------------------
4.38  RUN — execute a subroutine
------------------------------------------------------------------
  Signature: RUN TEXT

  Pauses the main script and jumps to the MARK with the matching
  name. When the runtime reaches RETURN, it comes back to the line
  straight after the RUN.

  A RUN with no matching MARK is a runtime fault:
  RUNTIME FAULT UNKNOWN MARK, exit 1.

  RUN may call another RUN. Each call adds one level, and the limit
  is 32 levels. A deeper call is a runtime fault:
  RUNTIME FAULT RUN DEPTH, exit 1.

  Related: MARK, RETURN, STOP.

  Example:
    SET IT1 200
    RUN CALCULATE_TAX
    SAY TAX APPLIED
    SAY IT5


------------------------------------------------------------------
4.39  RETURN — go back to where you RUN from
------------------------------------------------------------------
  Signature: RETURN

  Ends a subroutine and jumps back to the line after the RUN that
  called it. Slots are global, so values the subroutine wrote are
  still there after the return.

  RETURN leaves every loop inside the subroutine, then returns to
  the caller. The caller's own loop keeps running from the line
  after the RUN.

  If RETURN runs outside a subroutine, it acts like STOP and ends
  the program with exit code 0.

  Related: MARK, RUN.

  Example:
    MARK CALCULATE_TAX
    MULTI IT1 15
    DIV IT1 100
    ADD IT5 IT1
    RETURN


==================================================================
4. DYNAMIC MEMORY ADDITIONS
==================================================================

------------------------------------------------------------------
4.40  AT — indirect slot reference
------------------------------------------------------------------
  Signature: AT SLOT

  This is a "pointer". It reads the number stored inside SLOT and
  then fetches the value from that ITn slot. Use AT anywhere a VAL
  is accepted. It is part of the VAL and COUNT grammar.

  In simple words: AT IT1 means "go to the slot whose number is in
  IT1 and read it". This lets a loop walk through slots: raise the
  pointer, read the next box.

  If the number in SLOT is less than 1 (IT0 or negative), the
  command is a runtime fault: RUNTIME FAULT BAD POINTER, exit 1.

  AT reads only. There is no write-through form, so you cannot
  assign to AT SLOT. To write through a pointer, compute the value
  and copy it with SET, or keep a fixed slot for the result.

  Related: ITn, SET, §2.

  Example:
    SET IT1 10      # IT1 holds the number 10
    SET IT10 99     # IT10 holds the number 99
    SAY AT IT1      # Prints 99 (goes to IT10)

    # Dynamic loop through slots IT20, IT21, IT22
    SET IT1 20
    LOOP 3
        SAY AT IT1
        ADD IT1 1


==================================================================
5. WINDOW ADDITIONS
==================================================================

------------------------------------------------------------------
4.41  HIDE — make a window invisible
------------------------------------------------------------------
  Signature: HIDE SLOT

  Hides the window whose handle is in SLOT. The window keeps its
  state and its widgets in the background. SHOW brings it back.

  HIDE does not change which window is active. A bad handle is a
  runtime fault: RUNTIME FAULT BAD HANDLE, exit 1.

  Related: SHOW, WIN.

  Example:
    WIN IT90 MAIN MENU
    WIN IT91 SETTINGS MENU
    HIDE IT91


------------------------------------------------------------------
4.42  SHOW — make a window visible
------------------------------------------------------------------
  Signature: SHOW SLOT

  Reveals a previously hidden window and makes it the active
  target for layout commands. If the window is already visible,
  SHOW changes nothing, including the active window.

  A bad handle is a runtime fault: RUNTIME FAULT BAD HANDLE,
  exit 1.

  Related: HIDE, WIN.

  Example:
    HIDE IT90
    SHOW IT91


==================================================================
6. ADVANCED UI ADDITIONS (BONUS)
==================================================================

------------------------------------------------------------------
4.43  COLOR — change window accent color
------------------------------------------------------------------
  Signature: COLOR VAL

  Changes the active window's accent color. The color applies to
  bars, buttons and text highlights.

  VAL must be from 1 to 7. The language has no strings, so colors
  use retro rainbow numbers:
    1 = Red, 2 = Green, 3 = Yellow, 4 = Blue,
    5 = Magenta, 6 = Cyan, 7 = White.

  Any other value is a runtime fault: RUNTIME FAULT BAD COLOR,
  exit 1. COLOR needs an active window.

  Related: WIN, BAR, BTN.

  Example:
    WIN IT90 ALERT SYSTEM
    COLOR 1
    BAR IT2 100


------------------------------------------------------------------
4.44  ASKKEY — wait for a keypress
------------------------------------------------------------------
  Signature: ASKKEY SLOT

  Pauses the program until the user presses a key. It stores the
  ASCII code of that key in SLOT. This gives you "press any key to
  continue" screens without asking the user to press Enter.

  Keys that have no ASCII code (arrows, function keys) store 0.
  Enter stores 13.

  Watch out: ASKKEY does not consume a line. A later ASK can see
  the leftover Enter as an empty line and print INVALID NUMBER. If
  you mix the two, clear the input with ASK first or read the code
  with ASK.

  Related: ASK, CLEAR.

  Example:
    SAY GAME OVER
    ASKKEY IT1
    CLEAR
    SAY STARTING NEW GAME


==================================================================
4.45  THAN — optional readability suffix on comparisons
=================================================================
  Signature: <left> [NOT] (IS|LESS|MORE) THAN <right>

  THAN is a plain word you may write after IS, LESS or MORE. It
  is there to make a comparison read like English. It has no
  effect at runtime.

    IF IT2 LESS THAN 20      same as  IF IT2 LESS 20
    IF IT5 MORE THAN 99      same as  IF IT5 MORE 99
    IF IT1 IS THAN IT2       same as  IF IT1 IS IT2
    IF IT2 NOT LESS THAN IT3 same as  IF IT2 NOT LESS IT3

  Rules:
    - THAN may appear only right after IS, LESS or MORE, and only
      inside an IF or ELIF comparison.
    - THAN must come AFTER the operator. NOT comes BEFORE it.
    - THAN never changes the result, so a program that runs with
      THAN runs the same way without it.
    - THAN is not allowed anywhere else. A THAN in a VAL, a COUNT
      or a math line is a syntax error.

  WATCH OUT: THAN is a reserved keyword. Because text arguments
  are DATA, THIS IS SAFE: SAY MORE THAN HALF prints the words.
  But a line that starts with MORE, LESS, IS or THAN is still a
  syntax error, as it always was. Keep such words inside a TEXT
  argument or after another command word.

  Related: IS, LESS, MORE, NOT.

  Example:
    SET IT2 15
    IF IT2 LESS THAN 20
        SAY LOW OXYGEN
    ELSE
        SAY OXYGEN FINE
    # prints LOW OXYGEN

    IF IT2 NOT LESS THAN 20
        SAY AT LEAST 20
    ELSE
        SAY UNDER 20
    # prints UNDER 20, because 15 is not >= 20


=================================================================
UPDATED KEYWORD INDEX (45)
==================================================================
  IT  SET  M  LITERAL  TO  RANDIT  RANDNO  AT
  ADD  SUB  MULTI  DIV  MOD
  SAY  ASK  WAIT  BEEP  CLEAR  ASKKEY
  IF  ELIF  ELSE  IS  LESS  MORE  NOT  THAN
  LOOP  STOP  NEXT
  MARK  RUN  RETURN
  WIN  POS  SIZE  CLOSE  ROW  HIDE  SHOW  COLOR
  TEXT  BAR  BOX  BTN
==================================================================
`;
