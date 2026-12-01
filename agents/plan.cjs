'use strict';
const {makePlan}=require('./orchestrator.cjs');
const task=process.argv.slice(2).join(' ');if(!task.trim()){console.error('Usage: node agents/plan.cjs "task"');process.exitCode=2;}else console.log(JSON.stringify(makePlan(task),null,2));
