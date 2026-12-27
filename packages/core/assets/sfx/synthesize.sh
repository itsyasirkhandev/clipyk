#!/bin/sh
# Synthesizes the non-Kenney starter sounds from pure ffmpeg expressions, so
# the bundled pack carries zero third-party license risk beyond Kenney's CC0.
# Re-run to regenerate byte-similar (encoder-dependent) sources: sh synthesize.sh <outdir>
set -e
OUT="${1:-.}"
FF="${FFMPEG:-ffmpeg}"
# whoosh-soft: pink noise through a fading band sweep
$FF -y -f lavfi -i "anoisesrc=color=pink:duration=0.7:seed=7" -af "highpass=f=300,lowpass=f=2400,afade=t=in:d=0.15,afade=t=out:st=0.35:d=0.35,volume=1.4" "$OUT/whoosh-soft.wav"
# whoosh-fast: brighter, shorter
$FF -y -f lavfi -i "anoisesrc=color=white:duration=0.35:seed=11" -af "highpass=f=800,lowpass=f=5000,afade=t=in:d=0.05,afade=t=out:st=0.15:d=0.2,volume=1.2" "$OUT/whoosh-fast.wav"
# swoosh-exit: whoosh-soft reversed
$FF -y -f lavfi -i "anoisesrc=color=pink:duration=0.6:seed=13" -af "highpass=f=300,lowpass=f=2400,afade=t=in:d=0.1,afade=t=out:st=0.3:d=0.3,areverse,volume=1.3" "$OUT/swoosh-exit.wav"
# riser-short: quadratic pitch ramp + swelling noise
$FF -y -f lavfi -i "aevalsrc='0.35*sin(2*PI*(180+520*t*t)*t)*min(1,2.5*t)':d=1.1" -f lavfi -i "anoisesrc=color=pink:duration=1.1:seed=17" -filter_complex "[1]volume='0.25*t':eval=frame,highpass=f=600[n];[0][n]amix=inputs=2:duration=first,afade=t=out:st=0.95:d=0.15" "$OUT/riser-short.wav"
# boom-dramatic: sub sine thump with harmonic and long decay (the vine-boom register)
$FF -y -f lavfi -i "aevalsrc='0.95*sin(2*PI*55*t)*exp(-2.5*t)+0.3*sin(2*PI*110*t)*exp(-4*t)':d=1.6" -af "alimiter=limit=0.9" "$OUT/boom-dramatic.wav"
# tape-stop: 440->0 pitch slide via falling-rate expression
$FF -y -f lavfi -i "aevalsrc='0.5*sin(2*PI*330*(t-2.2*t*t/2/1.1))*(1-t/1.1)':d=1.1" -af "lowpass=f=3000" "$OUT/tape-stop.wav"
# vine-boom: punchy sub-bass thump with transient click
$FF -y -f lavfi -i "aevalsrc='0.95*sin(2*PI*(62-22*t)*t)*exp(-3.2*t)+0.25*sin(2*PI*125*t)*exp(-9*t)':d=1.4" -af "alimiter=limit=0.92" "$OUT/vine-boom.wav"
# swoosh-whip: crisp fast whip-pan swoosh
$FF -y -f lavfi -i "anoisesrc=color=white:duration=0.35:seed=23" -af "highpass=f=700,lowpass=f=6500,afade=t=in:d=0.04,afade=t=out:st=0.12:d=0.23,volume=1.35" "$OUT/swoosh-whip.wav"
# notification-ping: dual-tone social notification chime
$FF -y -f lavfi -i "aevalsrc='0.45*sin(2*PI*987.77*t)*exp(-6*t)*(lt(t,0.12))+0.5*sin(2*PI*1318.5*t)*exp(-5*(t-0.11))*gte(t,0.11)':d=0.55" -af "alimiter=limit=0.9" "$OUT/notification-ping.wav"
# camera-shutter: snappy mechanical shutter click
$FF -y -f lavfi -i "anoisesrc=color=white:duration=0.25:seed=31" -af "highpass=f=1200,lowpass=f=8000,volume='if(lt(t,0.03),1.8,if(between(t,0.06,0.10),1.4,0.05))':eval=frame,afade=t=out:st=0.12:d=0.13" "$OUT/camera-shutter.wav"
# glitch-burst: short digital stutter burst
$FF -y -f lavfi -i "anoisesrc=color=pink:duration=0.35:seed=37" -af "highpass=f=400,lowpass=f=5000,volume='if(lt(mod(t,0.07),0.035),1.6,0.1)':eval=frame,afade=t=out:st=0.22:d=0.13" "$OUT/glitch-burst.wav"
# coin-bling: rising two-note coin/reward chime
$FF -y -f lavfi -i "aevalsrc='0.45*sin(2*PI*987.77*t)*exp(-8*t)*lt(t,0.09)+0.5*sin(2*PI*1318.51*t)*exp(-5*(t-0.08))*gte(t,0.08)':d=0.55" -af "alimiter=limit=0.9" "$OUT/coin-bling.wav"
# success-chime: warm major-triad arpeggio chime
$FF -y -f lavfi -i "aevalsrc='0.35*sin(2*PI*523.25*t)*exp(-4*t)+0.35*sin(2*PI*659.25*t)*exp(-4*max(0,t-0.08))*gte(t,0.08)+0.4*sin(2*PI*783.99*t)*exp(-3.5*max(0,t-0.16))*gte(t,0.16)':d=0.7" -af "alimiter=limit=0.9" "$OUT/success-chime.wav"
# bass-drop: punchy pitch-dropping sub impact
$FF -y -f lavfi -i "aevalsrc='0.9*sin(2*PI*(110-70*min(1,t/0.45))*t)*exp(-2.2*t)':d=1.1" -af "alimiter=limit=0.92" "$OUT/bass-drop.wav"
# ui-toggle-on: crisp warm rising two-tone haptic pop for toggling a pill or switch on
$FF -y -f lavfi -i "aevalsrc='0.45*sin(2*PI*520*t)*exp(-24*t)*lt(t,0.055)+0.5*sin(2*PI*780*(t-0.045))*exp(-18*max(0,t-0.045))*gte(t,0.045)':d=0.22:s=48000" -af "lowpass=f=4200,alimiter=limit=0.9" "$OUT/ui-toggle-on.wav"
# ui-toggle-off: soft falling two-tone haptic pop for toggling a pill or switch off
$FF -y -f lavfi -i "aevalsrc='0.45*sin(2*PI*700*t)*exp(-24*t)*lt(t,0.055)+0.5*sin(2*PI*440*(t-0.045))*exp(-18*max(0,t-0.045))*gte(t,0.045)':d=0.22:s=48000" -af "lowpass=f=3600,alimiter=limit=0.9" "$OUT/ui-toggle-off.wav"
# wheel-detent: rapid soft haptic ratchet clicks for rolling pickers and counters
$FF -y -f lavfi -i "aevalsrc='0.55*sin(2*PI*1250*mod(t,0.055))*exp(-95*mod(t,0.055))+0.25*sin(2*PI*2500*mod(t,0.055))*exp(-140*mod(t,0.055))':d=0.36:s=48000" -af "highpass=f=300,lowpass=f=4500,afade=t=out:st=0.28:d=0.08,alimiter=limit=0.9" "$OUT/wheel-detent.wav"
# card-lift: subtle low-pass suction upward pitch sweep for lifting a card or long-press reveal
$FF -y -f lavfi -i "aevalsrc='0.65*sin(2*PI*(160+620*t)*t)*exp(-14*t)*(1-exp(-180*t))':d=0.24:s=48000" -af "lowpass=f=1800,alimiter=limit=0.9" "$OUT/card-lift.wav"
# card-drop: soft weighted haptic settle thud when a dragged card snaps into place
$FF -y -f lavfi -i "aevalsrc='0.75*sin(2*PI*(210-480*min(t,0.12))*t)*exp(-18*t)*(1-exp(-260*t))':d=0.22:s=48000" -af "lowpass=f=1400,alimiter=limit=0.9" "$OUT/card-drop.wav"
# paper-tear: crisp tactile paper rip for coupon tear-offs and card dismissals
$FF -y -f lavfi -i "anoisesrc=color=white:duration=0.35:sample_rate=48000:seed=43" -af "highpass=f=1400,lowpass=f=6800,volume='(0.65+0.35*sin(2*PI*28*t))*if(lt(t,0.03),t/0.03,1)':eval=frame,afade=t=out:st=0.22:d=0.13,alimiter=limit=0.9" "$OUT/paper-tear.wav"
# iris-pop: soft pitched liquid bubble pop for circular color-wipe scene transitions
$FF -y -f lavfi -i "aevalsrc='0.6*sin(2*PI*(340+1250*t)*t)*exp(-14*t)*(1-exp(-220*t))':d=0.28:s=48000" -af "lowpass=f=3800,alimiter=limit=0.9" "$OUT/iris-pop.wav"
