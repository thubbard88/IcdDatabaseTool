import { refusedName } from '../codeNames';
import type { BlockPort, SoftwareBlock } from '../model/types';

/**
 * The names that generated code cannot give a port, and those that C++ does not take. The generator asks here, and so do the
 * edits and Checks, so that a name that the editor takes is never the reason why a block is not generated.
 */

/**
 * Macros that the headers of generated files can bring in: a name of C, of POSIX or of GNU C++. With the library of clang, <array>
 * alone brings in most of them. An exact list, so that a name such as ERROR or SIGNAL stays free.
 */
const MACROS = new RegExp(`^(${[
  'NULL|EOF|errno|assert|offsetof|stdin|stdout|stderr|unix|linux|BUFSIZ|FILENAME_MAX|FOPEN_MAX|TMP_MAX|RAND_MAX|EXIT_(SUCCESS|FAILURE)|SEEK_(SET|CUR|END)|CLOCKS_PER_SEC',
  '(U?INT(_FAST|_LEAST)?\\d+|U?INTPTR|U?INTMAX|PTRDIFF|SIZE|SIG_ATOMIC|WCHAR|WINT)_(MIN|MAX|C)|CHAR_BIT|(S|U)?CHAR_(MIN|MAX)|U?(SHRT|INT|LONG|LLONG)_(MIN|MAX)|(BIG|LITTLE|PDP)_ENDIAN|BYTE_ORDER',
  'NAN|INFINITY|HUGE(_VAL[FL]?)?|MAXFLOAT|DOMAIN|SING|OVERFLOW|UNDERFLOW|PLOSS|TLOSS|math_errhandling|MATH_ERRNO|MATH_ERREXCEPT|FP_(NAN|INFINITE|ZERO|NORMAL|SUBNORMAL|ILOGB0|ILOGBNAN)',
  'M_(E|PI|PI_2|PI_4|1_PI|2_PI|2_SQRTPI|LN2|LN10|LOG2E|LOG10E|SQRT2|SQRT1_2)|FLT_(RADIX|ROUNDS|EVAL_METHOD)|DECIMAL_DIG|(FLT|DBL|LDBL)_(MIN|MAX|EPSILON|DIG|MANT_DIG|DECIMAL_DIG|TRUE_MIN|HAS_SUBNORM|(MIN|MAX)_(10_)?EXP)',
  'SIG(ABRT|ALRM|BUS|CHLD|CONT|FPE|HUP|ILL|INT|IO|KILL|PIPE|PROF|QUIT|SEGV|STOP|SYS|TERM|TRAP|TSTP|TTIN|TTOU|URG|USR1|USR2|VTALRM|WINCH|XCPU|XFSZ|_DFL|_ERR|_IGN)|NSIG',
  'E(2BIG|ACCES|ADDRINUSE|ADDRNOTAVAIL|AFNOSUPPORT|AGAIN|ALREADY|BADF|BADMSG|BUSY|CANCELED|CHILD|CONNABORTED|CONNREFUSED|CONNRESET|DEADLK|DESTADDRREQ|DOM|DQUOT|EXIST|FAULT|FBIG|HOSTDOWN|HOSTUNREACH|IDRM|ILSEQ|INPROGRESS|INTR|INVAL|IO|ISCONN|ISDIR|LOOP|MFILE|MLINK|MSGSIZE|MULTIHOP|NAMETOOLONG|NETDOWN|NETRESET|NETUNREACH|NFILE|NOBUFS|NODATA|NODEV|NOENT|NOEXEC|NOLCK|NOLINK|NOMEM|NOMSG|NOPROTOOPT|NOSPC|NOSR|NOSTR|NOSYS|NOTBLK|NOTCONN|NOTDIR|NOTEMPTY|NOTRECOVERABLE|NOTSOCK|NOTSUP|NOTTY|NXIO|OPNOTSUPP|OVERFLOW|OWNERDEAD|PERM|PIPE|PROTO|PROTONOSUPPORT|PROTOTYPE|RANGE|REMOTE|ROFS|SHUTDOWN|SPIPE|SRCH|STALE|TIME|TIMEDOUT|TXTBSY|USERS|WOULDBLOCK|XDEV)',
].join('|')})$`);
/** Macros with parameters. They only replace a name with "(" behind it, which is the name of a call. */
const CALL_MACROS = /^(major|minor|makedev|alloca|howmany|hton(l|ll|s)|ntoh(l|ll|s)|va_(arg|copy|end|start)|getc|putc|getchar|putchar|sigmask)$/;
/** Why a call port cannot have this name, beside what holds for every name. */
export const callNameRefusal = (name: string): string | undefined => (CALL_MACROS.test(name) ? 'it is a macro of the C library on some systems' : undefined);

/** Windows keeps these for devices: no file can have one of them, with any ending and in any case. */
const DEVICES = /^(aux|con|prn|nul|(com|lpt)[1-9])$/i;

/**
 * Why generated C++ cannot use a name of a block, port, type, member or value, or undefined when it can. `file`: files have
 * the name too, as they have that of a block.
 */
export function cppNameRefusal(name: string, file = false): string | undefined {
  if (file && DEVICES.test(name)) return 'Windows can make no file with this name';
  const why = refusedName(name, true);
  if (why) return why;
  if (name.includes('__') || /^_[A-Z]/.test(name)) return 'C++ keeps such names for the compiler';
  return MACROS.test(name) ? 'it is a macro of the C++ library' : undefined;
}

type Form = Pick<SoftwareBlock, 'kind' | 'parent' | 'source'>;
type Use = Pick<BlockPort, 'direction' | 'call'>;

/** What the class of a parent declares besides its ports, when it needs them. */
const PARENT = ['Parts', 'Signals', 'Children', 'Last', 'Counters', 'parts_', 'signals_', 'children_', 'last_', 'counters_'];

/** Every name that the generated class `Block` of a block can declare, but for the port tag and the calls from outside. */
export function declaredNames(block: Form): readonly string[] {
  if (block.kind === 'parent') return [...(block.parent === undefined ? ['Inputs', 'Outputs'] : ['In', 'Out']), 'Block', 'init', 'step', ...PARENT];
  return ['In', 'Out', 'Block', 'step', ...(block.kind === 'code' && block.source?.form !== 'class' ? [] : ['init'])];
}

/**
 * The names that a port of this block cannot have, as the code around it declares them (test/blocks/generate/portNames.test.ts
 * asks the compiler). A port with a value, and one that calls, is a member of a struct. It can have any of these names, also
 * that of its own struct, as no struct here has a constructor.
 */
export function takenNames(block: Form, { direction, call }: Use): readonly string[] {
  if (!call) return [];
  // A function: of the hand code, which derives from the class, or of the class of a root.
  if (direction === 'in' && (block.kind === 'code' || (block.kind === 'parent' && block.parent === undefined))) return [...new Set([...declaredNames(block), 'init'])];
  // No call port is named as a function that each block has (section 6).
  return ['init', 'step'];
}

/** Why the generated code cannot have a port with this name, as a sentence. Undefined when it can, as far as C++ takes the name. */
export function takenRefusal(block: Form, name: string, port: Use): string | undefined {
  if (!takenNames(block, port).includes(name)) return undefined;
  return `A call port cannot have the name ${name} here, as the generated code uses it. Give it another name.`;
}
