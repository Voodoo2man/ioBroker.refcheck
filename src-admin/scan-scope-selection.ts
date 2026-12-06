export function setBranchExcluded(paths: string[], branch: string, excluded: boolean): string[] {
    const remaining = paths.filter(path => path !== branch && !path.startsWith(`${branch}.`));
    return excluded ? [...remaining, branch] : remaining;
}

export function branchExcluded(
    excluded: string[],
    included: string[],
    branch: string,
    defaultExcluded = false,
): boolean {
    let nearestLength = -1;
    let isExcluded = defaultExcluded;
    for (const path of excluded) {
        if ((branch === path || branch.startsWith(`${path}.`)) && path.length > nearestLength) {
            nearestLength = path.length;
            isExcluded = true;
        }
    }
    for (const path of included) {
        if ((branch === path || branch.startsWith(`${path}.`)) && path.length >= nearestLength) {
            nearestLength = path.length;
            isExcluded = false;
        }
    }
    return isExcluded;
}

export function hasMixedBranchState(
    excluded: string[],
    included: string[],
    branch: string,
    defaultExcluded = false,
): boolean {
    const branchIsExcluded = branchExcluded(excluded, included, branch, defaultExcluded);
    return [...excluded, ...included].some(
        path =>
            path.startsWith(`${branch}.`) &&
            branchExcluded(excluded, included, path, defaultExcluded) !== branchIsExcluded,
    );
}

export function setBranchState(
    excluded: string[],
    included: string[],
    branch: string,
    isExcluded: boolean,
    defaultExcluded = false,
): { excluded: string[]; included: string[] } {
    const nextExcluded = setBranchExcluded(excluded, branch, isExcluded);
    const nextIncluded = setBranchExcluded(included, branch, false);
    if (!isExcluded && branchExcluded(nextExcluded, nextIncluded, branch, defaultExcluded)) {
        nextIncluded.push(branch);
    }
    return { excluded: nextExcluded, included: nextIncluded };
}
