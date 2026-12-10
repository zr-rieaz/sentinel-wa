let isStopped = false;

function stopAllTasks() {
    isStopped = true;
}

function resetStopFlag() {
    isStopped = false;
}

function shouldStop() {
    return isStopped;
}

module.exports = { stopAllTasks, resetStopFlag, shouldStop };
