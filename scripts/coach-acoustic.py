"""Run the physical microphone test. Keep recordings and Xcode results outside Git."""
import argparse
from datetime import datetime
import hashlib
import json
from pathlib import Path
import plistlib
import re
import subprocess
import time

CASES = {
    'linked': ['voyelle', 'voyelle-repetee', 'reprise-liee'],
    'isolated': ['voyelle', 'mot-correct', 'suite'],
    'omission': ['omission', 'reprise-liee'],
    'clean': ['suite'],
    'qadr': ['qadr-ou', 'qadr-ou-repete', 'qadr-i-suite'],
    'qadr-change': ['qadr-ou', 'qadr-a-repete', 'qadr-i-suite'],
}


def test_spec(template, case):
    spec = plistlib.loads(template.read_bytes())
    env = spec['AppUITests'].setdefault('EnvironmentVariables', {})
    ayah = 2 if case == 'clean' else 1
    surah, title = (97, 'Al-Qadr') if case.startswith('qadr') else (112, 'Ikhlas')
    env.update(QC_START_PATH=f'/hifdh?surah={surah}&ayah={ayah}', QC_SURAH_PREFIX=title + ' (',
               QC_MODE='teacher', QC_VOICE_TRACE='1', QC_HOLD_SECONDS='65' if case.startswith('qadr') else '57' if case == 'linked' else '42',
               QC_EXPECT_AYAH='3', QC_EXPECT_CORRECTION=str(int(case != 'clean')))
    return plistlib.dumps(spec)


def run(args):
    clips = CASES[args.case]
    hashes = json.loads(Path(__file__).with_name('coach-acoustic-fixtures.json').read_text())
    for name in clips:
        path = args.audio_dir / (name + '.wav')
        if hashlib.sha256(path.read_bytes()).hexdigest() != hashes[path.name]:
            raise ValueError(f'Extrait différent du témoin : {name}')
    stamp = datetime.now().strftime('%Y%m%d-%H%M%S')
    out = args.audio_dir.parent / f'{stamp}-{args.case}'
    out.mkdir()
    # Xcode resolves the test and app paths relative to the xctestrun file.
    spec = args.xctestrun.with_name(f'Coach-{stamp}.xctestrun')
    spec.write_bytes(test_spec(args.xctestrun, args.case))
    cmd = ['xcodebuild', 'test-without-building', '-xctestrun', str(spec),
           '-destination', 'id=' + args.device, '-parallel-testing-enabled', 'NO',
           '-only-testing:AppUITests/MemorizationCoachUITests/testOpenTeacherAndMonitorLive',
           '-resultBundlePath', str(out / 'test.xcresult')]
    metrics = dict(detected=0, expected=0, refused=0, clean=0, unclear=0, resumed=0, eligible=0, reachedVerse3=False)
    played = []
    observed = []
    surah, title = (97, 'Al-Qadr') if args.case.startswith('qadr') else (112, 'Ikhlas')
    errors = set(clips) & {'voyelle', 'voyelle-repetee', 'omission', 'qadr-ou', 'qadr-ou-repete', 'qadr-a-repete'}
    linked = {'reprise-liee', 'qadr-i-suite'}
    accepted = {'mot-correct', *linked}
    metrics['exactVowel'] = 0
    start = time.monotonic()
    last = None
    blocked = False
    audio = None

    def play(name, delay):
        nonlocal audio, last
        time.sleep(delay)
        print(f'{time.monotonic()-start:.1f}s → {name}', flush=True)
        audio = subprocess.Popen(['afplay', str(args.audio_dir / (name + '.wav'))])
        last = name
        played.append(name)
        if name in errors:
            metrics['expected'] += 1
        else:
            metrics['clean'] += 1
            if name in accepted:
                metrics['eligible'] += 1

    volume_command = ['osascript','-e']
    initial = int(subprocess.check_output(volume_command + ['output volume of (get volume settings)'], text=True))
    try:
        if args.volume is not None:
            subprocess.run(volume_command + [f'set volume output volume {args.volume}'], check=True)
        with (out / 'xcode.log').open('w') as log, subprocess.Popen(
                cmd, stdout=subprocess.PIPE, stderr=subprocess.STDOUT, text=True, errors='replace') as runner:
            for line in runner.stdout:
                log.write(line)
                log.flush()
                if '[UITEST]' not in line:
                    continue
                entry = line.split('[UITEST] ', 1)[-1].strip()
                print(entry, flush=True)
                observed.append(entry)
                if blocked or 'TAPPING_STOP' in entry:
                    blocked = True
                    continue
                if not played and 'STATE=LISTENING' in entry:
                    play(clips[0], 4.8)
                    continue
                if not played:
                    continue
                if audio.poll() not in (0, None):
                    blocked = True
                    continue
                if 'CORRECTION_MIC_READY' in entry:
                    if last in accepted or last == 'suite':
                        if 'Son à réécouter' not in entry:
                            metrics['refused'] += 1
                        else:
                            metrics['unclear'] += 1
                        blocked = True
                        continue
                    target = f'coach-diagnosis-{surah}-1-4' in entry
                    reason = 'oublié' if last == 'omission' else 'voyelle'
                    if 'Son à réécouter' in entry:
                        metrics['unclear'] += 1
                    elif target and reason in entry.lower():
                        metrics['detected'] += 1
                        expected_phone = {'qadr-ou': (33, 'ou'), 'qadr-ou-repete': (33, 'ou'), 'qadr-a-repete': (31, 'a')}.get(last)
                        if expected_phone:
                            code, vowel = expected_phone
                            if f'vowel_sub expected=32 heard={code}' in entry and f'« {vowel} »' in entry:
                                metrics['exactVowel'] += 1
                    if not target or len(played) == len(clips):
                        blocked = True
                        continue
                    play(clips[len(played)], .8)
                match = re.search(r'STATE=LISTENING .*readout=.*' + re.escape(title) + r' \((\d+)\)', entry)
                if match:
                    ayah = int(match[1])
                    if ayah == 2 and last in accepted:
                        metrics['resumed'] = 1
                        if last == 'mot-correct' and len(played) < len(clips):
                            play(clips[len(played)], .8)
                    if ayah == 3 and (last in linked or last == 'suite'):
                        metrics['reachedVerse3'] = True
        result = dict(case=args.case, played=played, metrics=metrics, events=observed,
                      completed=runner.returncode == 0 and played == clips and metrics['reachedVerse3'])
        (out / 'result.json').write_text(json.dumps(result, indent=2, ensure_ascii=False))
        print(out, metrics, flush=True)
        exact = not args.case.startswith('qadr') or metrics['exactVowel'] == metrics['expected']
        return 0 if result['completed'] and not metrics['refused'] and metrics['detected'] == metrics['expected'] and exact else 1
    finally:
        if args.volume is not None:
            subprocess.run(volume_command + [f'set volume output volume {initial}'])
        spec.unlink(missing_ok=True)
        if audio and audio.poll() is None:
            audio.terminate()
            audio.wait()


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--device', required=True)
    parser.add_argument('--xctestrun', type=Path, required=True)
    parser.add_argument('--audio-dir', type=Path, required=True)
    parser.add_argument('--volume', type=int, choices=range(1, 76))
    parser.add_argument('--case', choices=CASES, required=True)
    raise SystemExit(run(parser.parse_args()))
